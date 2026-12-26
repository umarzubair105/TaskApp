import { Injectable, inject, signal } from '@angular/core';
import { db } from './db';
import { IdentityService, nowSec, uid } from './identity.service';
import { IncomingEvent, NostrService } from './nostr.service';
import { NotifyService } from './notify.service';
import { AppEvent, Hex, LocalRoom, RoomState, Task } from './models';
import * as rules from './rules';

const MARGIN = 3 * 24 * 3600; // gift-wrap timestamps can be up to 2 days in the past

/**
 * Offline-first sync:
 *  - every change is saved locally first, then queued in the outbox;
 *  - the outbox is sent whenever the device is online (app open, back online, every minute);
 *  - incoming events are checked against the room rules before being stored.
 */
@Injectable({ providedIn: 'root' })
export class SyncService {
  private nostr = inject(NostrService);
  private identity = inject(IdentityService);
  private notify = inject(NotifyService);

  readonly pending = signal(0);          // outbox size, for the "waiting to send" badge
  readonly lastSyncAt = signal<number | null>(null);
  readonly online = signal(navigator.onLine);

  private sub: { close: () => void } | null = null;
  private flushing = false;
  private parked: IncomingEvent[] = [];  // events that arrived before their room record
  private started = false;

  async start(): Promise<void> {
    if (!this.started) {
      this.started = true;
      window.addEventListener('online', () => { this.online.set(true); this.syncNow(); });
      window.addEventListener('offline', () => this.online.set(false));
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.syncNow();
      });
      setInterval(() => this.flush(), 60_000);
    }
    await this.resubscribe();
    await this.refreshPending();
    this.flush();
  }

  /** Reconnect the live subscription (call after keys change: new room, pairing, restore). */
  async resubscribe(): Promise<void> {
    this.sub?.close();
    const keys = new Map<Hex, Uint8Array>();
    const rooms = await db.rooms.where('status').anyOf('pending', 'active').toArray();
    for (const r of rooms) keys.set(r.myPubkey, this.identity.key(r.keyIndex).sk);
    for (const p of await db.pendingJoins.toArray()) keys.set(p.pubkey, this.identity.key(p.keyIndex).sk);
    if (keys.size === 0) return;

    const oldest = rooms.length ? Math.min(...rooms.map(r => r.lastSync)) : 0;
    const since = Math.max(0, oldest - MARGIN);
    this.sub = this.nostr.subscribe(keys, since, e => this.receive(e), () => this.caughtUp());
  }

  /**
   * After restoring from the 12 words: look for rooms that belong to the first
   * `maxIndex` derived keys (each room uses one key index), and add them back.
   */
  async restoreRooms(maxIndex = 30, waitMs = 8000): Promise<number> {
    const keys = new Map<Hex, Uint8Array>();
    const indexOf = new Map<Hex, number>();
    for (let i = 1; i <= maxIndex; i++) {
      const k = this.identity.key(i);
      keys.set(k.pk, k.sk);
      indexOf.set(k.pk, i);
    }
    const found = new Map<string, LocalRoom>();
    let highest = 0;
    await new Promise<void>(resolve => {
      const timer = setTimeout(done, waitMs);
      const sub = this.nostr.subscribe(keys, 0, e => {
        if (e.payload.type !== 'room.state') return;
        const s = e.payload.state;
        const idx = indexOf.get(e.recipient)!;
        highest = Math.max(highest, idx);
        if (!rules.isMember(s, e.recipient) || !rules.isAdmin(s, e.sender)) return;
        const prev = found.get(s.roomId);
        if (!prev || (prev.state && prev.state.version < s.version)) {
          found.set(s.roomId, {
            roomId: s.roomId, keyIndex: idx, myPubkey: e.recipient, status: 'active',
            state: s, lastSync: 0, unread: 0,
          });
        }
      }, done);
      function done() { clearTimeout(timer); sub.close(); resolve(); }
    });
    for (const r of found.values()) {
      if (!(await db.rooms.get(r.roomId))) await db.rooms.put(r);
    }
    await this.identity.bumpKeyIndex(highest);
    await this.resubscribe();
    return found.size;
  }

  async syncNow(): Promise<void> {
    await this.flush();
    await this.resubscribe();
  }

  // --- outgoing ---------------------------------------------------------------------------

  /** Queue an event for delivery. Saved to the outbox first, so nothing is lost offline. */
  async queue(roomId: string, payload: AppEvent, recipients: Hex[]): Promise<void> {
    await db.outbox.add({ roomId, payload, recipients, createdAt: Date.now(), attempts: 0 });
    await this.refreshPending();
    this.flush();
  }

  async flush(): Promise<void> {
    if (this.flushing || !navigator.onLine) return;
    this.flushing = true;
    try {
      for (const item of await db.outbox.orderBy('createdAt').toArray()) {
        const room = await db.rooms.get(item.roomId);
        if (!room) { await db.outbox.delete(item.id!); continue; }
        const { sk, pk } = this.identity.key(room.keyIndex);
        try {
          await this.nostr.send(item.payload, sk, item.recipients, pk);
          await db.outbox.delete(item.id!);       // only after a relay accepted it
        } catch {
          await db.outbox.update(item.id!, { attempts: item.attempts + 1 });
          break;                                   // probably offline: try again later
        }
      }
    } finally {
      this.flushing = false;
      await this.refreshPending();
    }
  }

  private async refreshPending() {
    this.pending.set(await db.outbox.count());
  }

  // --- incoming ---------------------------------------------------------------------------

  private async caughtUp() {
    const t = nowSec();
    const rooms = await db.rooms.where('status').equals('active').toArray();
    await Promise.all(rooms.map(r => db.rooms.update(r.roomId, { lastSync: t })));
    this.lastSyncAt.set(Date.now());
  }

  private async receive(e: IncomingEvent): Promise<void> {
    if (await db.seen.get(e.rumorId)) return;
    const handled = await this.apply(e);
    if (handled) await db.seen.put({ id: e.rumorId, at: Date.now() });
    else this.parked.push(e);
    if (this.parked.length > 500) this.parked.shift();
  }

  /** Returns false if the event can't be judged yet (its room record hasn't arrived). */
  private async apply(e: IncomingEvent): Promise<boolean> {
    const p = e.payload;

    if (p.type === 'room.state') {
      await this.applyRoomState(e, p.state);
      return true;
    }

    const roomId = p.type === 'task.upsert' ? p.task.roomId
      : p.type === 'task.delete' || p.type === 'room.leave' ? p.roomId
      : p.type === 'task.comment' ? p.comment.roomId
      : p.message.roomId;
    const room = await db.rooms.get(roomId);
    if (!room?.state) return false;
    if (room.myPubkey !== e.recipient) return true;   // wrong key for this room: drop
    const s = room.state;
    if (!rules.isMember(s, e.sender)) return false;   // maybe added in a newer room record
    const fromOther = e.sender !== room.myPubkey;

    switch (p.type) {
      case 'task.upsert': {
        const existing = await db.tasks.get(p.task.id);
        const series = p.task.id.split(':')[0];
        const previous = existing ? undefined : (await db.tasks.where('roomId').equals(roomId)
          .filter(t => t.id === series || t.id.startsWith(series + ':')).sortBy('createdAt')).pop();
        const merged = rules.mergeTask(s, e.sender, existing, p.task, previous);
        if (merged) {
          await db.tasks.put(merged);
          await db.history.put({
            id: e.rumorId, taskId: merged.id, roomId, by: e.sender, at: merged.updatedAt,
            change: p.change ?? (existing ? 'Updated' : 'Created'),
          });
          if (fromOther) await this.bumpUnread(roomId, e.sender, existing ? 'updated a task' : 'added a task');
        }
        return true;
      }
      case 'task.delete': {
        if (!rules.canDeleteTask(s, e.sender)) return true;
        await this.deleteTasksLocally(p.taskIds);
        return true;
      }
      case 'task.comment': {
        const task = await db.tasks.get(p.comment.taskId);
        if (!task) return false;
        if (p.comment.author !== e.sender || !rules.canSeeTask(s, e.sender, task)) return true;
        await db.comments.put(p.comment);
        if (fromOther) await this.bumpUnread(roomId, e.sender, 'commented on a task');
        return true;
      }
      case 'chat.message': {
        if (!rules.canAcceptMessage(s, e.sender, p.message)) return true;
        await db.messages.put(p.message);
        if (fromOther) await this.bumpUnread(roomId, e.sender, 'sent a message');
        return true;
      }
      case 'room.leave': {
        // An admin's device removes a member who left.
        if (rules.isAdmin(s, room.myPubkey) && e.sender !== room.myPubkey) {
          const next = this.bump(s, room.myPubkey, {
            members: s.members.filter(m => m.pubkey !== e.sender),
            groups: s.groups.map(g => ({ ...g, members: g.members.filter(m => m !== e.sender) })),
          });
          await this.publishRoomState(room, next, s);
        }
        return true;
      }
    }
  }

  private async applyRoomState(e: IncomingEvent, incoming: RoomState) {
    const room = await db.rooms.get(incoming.roomId);

    if (!room) {
      // An invitation: an admin added one of our pending join keys to their room.
      const join = await db.pendingJoins.where('pubkey').equals(e.recipient).first();
      if (!join) return;
      if (!rules.acceptRoomState(undefined, incoming, e.sender)) return;
      if (!rules.isMember(incoming, e.recipient)) return;
      const local: LocalRoom = {
        roomId: incoming.roomId, keyIndex: join.keyIndex, myPubkey: join.pubkey,
        status: 'pending', invitedBy: e.sender, state: incoming, lastSync: 0, unread: 0,
      };
      await db.rooms.put(local);
      await db.pendingJoins.delete(join.keyIndex);
      await this.resubscribe();
      await this.replayParked();
      return;
    }

    if (room.myPubkey !== e.recipient) return;
    if (!rules.acceptRoomState(room.state, incoming, e.sender)) return;
    const stillMember = rules.isMember(incoming, room.myPubkey);
    await db.rooms.update(room.roomId, { state: incoming, status: stillMember ? room.status : 'left' });
    await this.replayParked();
  }

  private async replayParked() {
    const list = this.parked;
    this.parked = [];
    for (const e of list) await this.receive(e);
  }

  private async bumpUnread(roomId: string, sender?: Hex, what = 'sent an update') {
    const r = await db.rooms.get(roomId);
    if (!r) return;
    await db.rooms.update(roomId, { unread: (r.unread ?? 0) + 1 });
    if (r.status === 'active' && sender && this.started && this.lastSyncAt() !== null) {
      // only for live events, not for history downloaded at start-up
      this.notify.show(r.state?.name ?? 'Room', `${rules.memberName(r.state, sender)} ${what}`, roomId);
    }
  }

  // --- helpers used by the feature services ---------------------------------------------------

  bump(s: RoomState, by: Hex, patch: Partial<RoomState>): RoomState {
    return { ...s, ...patch, version: s.version + 1, updatedAt: Date.now(), updatedBy: by };
  }

  /**
   * Save a new room record and send it to every member, including people who
   * were just removed (so their device knows they are out).
   */
  async publishRoomState(room: LocalRoom, next: RoomState, previous?: RoomState): Promise<void> {
    await db.rooms.update(room.roomId, { state: next });
    const recipients = new Set(next.members.map(m => m.pubkey));
    previous?.members.forEach(m => recipients.add(m.pubkey));
    await this.queue(room.roomId, { type: 'room.state', state: next }, [...recipients]);
  }

  async deleteTasksLocally(taskIds: string[]) {
    await db.transaction('rw', db.tasks, db.comments, db.history, async () => {
      await db.tasks.bulkDelete(taskIds);
      await db.comments.where('taskId').anyOf(taskIds).delete();
      await db.history.where('taskId').anyOf(taskIds).delete();
    });
  }

  newId(): string { return uid(); }
}

export type { Task };
