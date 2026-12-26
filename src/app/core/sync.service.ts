import { Injectable, inject, signal } from '@angular/core';
import { db } from './db';
import { HOME_KEY_INDEX, IdentityService, nowSec, uid } from './identity.service';
import { IncomingEvent, NostrService } from './nostr.service';
import { NotifyService } from './notify.service';
import { AppEvent, Hex, LocalRoom, RoomState, SELF_ROOM, SelfKeyEntry, Task } from './models';
import * as rules from './rules';

const MARGIN = 3 * 24 * 3600;      // gift-wrap timestamps can be up to 2 days in the past
const SELF_KEYS = 'self.keys';     // kv: my key notes, from all my devices
const LEGACY_INDEXES = Array.from({ length: 30 }, (_, i) => i + 1); // keys used by early versions

/**
 * Offline-first sync:
 *  - every change is saved locally first, then queued in the outbox;
 *  - the outbox is sent whenever the device is online (app open, back online, every minute);
 *  - incoming events are checked against the room rules before being stored.
 *
 * Several devices of one person (e.g. phone + laptop, same 12 words) stay in step
 * through the person's home key: whenever a device starts using a new room key
 * (new room, join code, accepted or left room) it sends a note to the home key,
 * and the other devices start listening on that key too.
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
  /** keys announced by my devices that have no room on this device yet: pubkey → note */
  private watched = new Map<Hex, SelfKeyEntry>();
  private resubTimer?: ReturnType<typeof setTimeout>;
  private lastEventAt = 0;               // for "wait until the relays go quiet"
  private busy = 0;                      // events waiting or being processed
  private chain: Promise<void> = Promise.resolve(); // incoming events are processed one at a time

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
  async resubscribe(extraWatch: SelfKeyEntry[] = []): Promise<void> {
    clearTimeout(this.resubTimer);
    this.sub?.close();
    const keys = new Map<Hex, Uint8Array>();
    const home = this.identity.homeKey();
    keys.set(home.pk, home.sk);

    const rooms = await db.rooms.where('status').anyOf('pending', 'active').toArray();
    for (const r of rooms) keys.set(r.myPubkey, this.identity.key(r.keyIndex).sk);
    for (const p of await db.pendingJoins.toArray()) keys.set(p.pubkey, this.identity.key(p.keyIndex).sk);

    // keys my other devices told me about, whose room this device doesn't have yet
    const allRooms = await db.rooms.toArray();
    const haveIndex = new Set(allRooms.map(r => r.keyIndex));
    const watched = new Map<Hex, SelfKeyEntry>();
    for (const e of [...Object.values(await this.selfKeys()), ...extraWatch]) {
      if (e.purpose === 'left' || haveIndex.has(e.index)) continue;
      const k = this.identity.key(e.index);
      keys.set(k.pk, k.sk);
      watched.set(k.pk, e);
    }
    // keep keys that are still being looked at (e.g. during a restore), swap in one step
    for (const [pk, e] of this.watched) if (!haveIndex.has(e.index) && !watched.has(pk)) {
      watched.set(pk, e);
      keys.set(pk, this.identity.key(e.index).sk);
    }
    this.watched = watched;

    // New keys need their full history; otherwise continue from the last sync.
    const oldest = rooms.length ? Math.min(...rooms.map(r => r.lastSync)) : 0;
    const since = this.watched.size ? 0 : Math.max(0, oldest - MARGIN);
    this.sub = this.nostr.subscribe(keys, since, e => this.receive(e), () => this.caughtUp());
  }

  /** Resubscribe soon (several key notes often arrive together). */
  private resubscribeSoon() {
    clearTimeout(this.resubTimer);
    this.resubTimer = setTimeout(() => this.resubscribe(), 500);
  }

  /**
   * Find my rooms again: after restoring from the 12 words, or on a second device.
   * Reads the notes my devices left on my home key, plus the keys early versions used.
   */
  async restoreRooms(waitMs = 8000): Promise<number> {
    const count = () => db.rooms.where('status').anyOf('pending', 'active').count();
    const before = await count();
    const legacy: SelfKeyEntry[] = LEGACY_INDEXES.map(index => ({ index, purpose: 'room', at: 0 }));

    // Pass 1: my home-key notes and the legacy keys, full history.
    this.lastSyncAt.set(null);
    await this.resubscribe(legacy);
    await this.settle(waitMs);

    // Pass 2: the keys those notes pointed to (resubscribe watches them from the start),
    // repeated while new rooms keep turning up.
    for (let pass = 0; pass < 3; pass++) {
      const found = await count();
      clearTimeout(this.resubTimer);
      this.lastSyncAt.set(null);
      await this.resubscribe();
      await this.settle(waitMs);
      if ((await count()) === found && pass > 0) break;
    }
    return Math.max(0, (await count()) - before);
  }

  async syncNow(): Promise<void> {
    await this.flush();
    await this.resubscribe();
  }

  // --- my own devices ------------------------------------------------------------------------

  /** Tell my other devices about a key I started (or stopped) using. */
  async announce(entry: Omit<SelfKeyEntry, 'at'>): Promise<void> {
    const full: SelfKeyEntry = { ...entry, at: Date.now() };
    // same queue as incoming events, so two changes to the note list never overlap
    this.chain = this.chain.then(() => this.mergeSelfKeys([full])).then(() => undefined);
    await this.chain;
    await this.queue(SELF_ROOM, { type: 'self.keys', entries: [full] }, [this.identity.homeKey().pk]);
  }

  private async selfKeys(): Promise<Record<string, SelfKeyEntry>> {
    return (await db.getKv<Record<string, SelfKeyEntry>>(SELF_KEYS)) ?? {};
  }

  /** Keep the newest note per key index. Returns the notes that changed something. */
  private async mergeSelfKeys(entries: SelfKeyEntry[]): Promise<SelfKeyEntry[]> {
    const map = await this.selfKeys();
    const changed: SelfKeyEntry[] = [];
    for (const e of entries) {
      if (!Number.isInteger(e.index) || e.index <= HOME_KEY_INDEX) continue;
      const cur = map[e.index];
      if (!cur || cur.at < e.at) { map[e.index] = e; changed.push(e); }
    }
    if (changed.length) {
      await db.setKv(SELF_KEYS, map);
      await this.identity.markUsed(changed.map(e => e.index));
    }
    return changed;
  }

  /** A note from another of my devices arrived: follow it on this device. */
  private async applySelfKeys(entries: SelfKeyEntry[]): Promise<void> {
    const changed = await this.mergeSelfKeys(entries);
    let keysChanged = false;
    for (const e of changed) {
      const room = await db.rooms.filter(r => r.keyIndex === e.index).first();
      const { pk } = this.identity.key(e.index);
      if (e.purpose === 'join') {
        if (!room && !(await db.pendingJoins.get(e.index))) {
          await db.pendingJoins.put({ keyIndex: e.index, pubkey: pk, name: e.name ?? '', createdAt: e.at });
          keysChanged = true;
        }
      } else if (e.purpose === 'room') {
        await db.pendingJoins.delete(e.index);
        if (room && room.status === 'pending') await db.rooms.update(room.roomId, { status: 'active' });
        if (!room) keysChanged = true;
      } else if (e.purpose === 'left') {
        await db.pendingJoins.delete(e.index);
        if (room && room.status !== 'left') await db.rooms.update(room.roomId, { status: 'left' });
        keysChanged = true;
      }
    }
    if (keysChanged) {
      await this.refreshWatched();
      await this.replayParked();
      this.resubscribeSoon();
    }
  }

  /** Update the watched-key list right away (the subscription follows shortly). */
  private async refreshWatched() {
    const haveIndex = new Set((await db.rooms.toArray()).map(r => r.keyIndex));
    for (const e of Object.values(await this.selfKeys())) {
      if (e.purpose === 'left' || haveIndex.has(e.index)) continue;
      this.watched.set(this.identity.key(e.index).pk, e);
    }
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
        let key: { sk: Uint8Array; pk: string };
        if (item.roomId === SELF_ROOM) key = this.identity.homeKey();
        else {
          const room = await db.rooms.get(item.roomId);
          if (!room) { await db.outbox.delete(item.id!); continue; }
          key = this.identity.key(room.keyIndex);
        }
        try {
          await this.nostr.send(item.payload, key.sk, item.recipients, key.pk);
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

  /** Incoming events are handled strictly one after another, so no two of them change the same data at once. */
  private receive(e: IncomingEvent): Promise<void> {
    this.lastEventAt = Date.now();
    this.busy++;
    this.chain = this.chain.then(() => this.process(e)).catch(err => console.error('sync', err));
    return this.chain;
  }

  private async process(e: IncomingEvent): Promise<void> {
    try {
      if (await db.seen.get(e.rumorId)) return;
      const handled = await this.apply(e);
      if (handled) await db.seen.put({ id: e.rumorId, at: Date.now() });
      else this.parked.push(e);
      if (this.parked.length > 500) this.parked.shift();
    } finally {
      this.busy--;
      this.lastEventAt = Date.now();
    }
  }

  /** Wait until the relays have sent everything and every event has been processed. */
  private async settle(maxMs: number): Promise<void> {
    await waitFor(() => this.lastSyncAt() !== null, maxMs);
    await waitFor(() => this.busy === 0 && Date.now() - this.lastEventAt > 1500, maxMs);
  }

  /** Returns false if the event can't be judged yet (its room record hasn't arrived). */
  private async apply(e: IncomingEvent): Promise<boolean> {
    const p = e.payload;

    if (p.type === 'self.keys') {
      // only accepted from my own home key, to my own home key
      const home = this.identity.homeKey().pk;
      if (e.sender === home && e.recipient === home && Array.isArray(p.entries)) await this.applySelfKeys(p.entries);
      return true;
    }

    if (p.type === 'room.state') return this.applyRoomState(e, p.state);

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
        // An admin's device removes a member who left. Our own leave (from another device) is ignored here.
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

  /** Returns false when the record can't be placed yet (kept and tried again later). */
  private async applyRoomState(e: IncomingEvent, incoming: RoomState): Promise<boolean> {
    const room = await db.rooms.get(incoming.roomId);

    if (!room) {
      // Either an invitation to one of our join keys, or a room that another of
      // my devices created or joined.
      const join = await db.pendingJoins.where('pubkey').equals(e.recipient).first();
      const note = this.watched.get(e.recipient);
      if (!join && !note) return false;               // the note about this key may still be on its way
      if (note?.roomId && note.roomId !== incoming.roomId) return true;
      if (!rules.acceptRoomState(undefined, incoming, e.sender)) return true;
      if (!rules.isMember(incoming, e.recipient)) return true;
      const keyIndex = join?.keyIndex ?? note!.index;
      const accepted = note?.purpose === 'room';
      const local: LocalRoom = {
        roomId: incoming.roomId, keyIndex, myPubkey: e.recipient,
        status: accepted ? 'active' : 'pending', invitedBy: accepted ? undefined : e.sender,
        state: incoming, lastSync: 0, unread: 0,
      };
      await db.rooms.put(local);
      if (join) await db.pendingJoins.delete(join.keyIndex);
      this.watched.delete(e.recipient);
      await this.replayParked();
      this.resubscribeSoon();
      return true;
    }

    if (room.myPubkey !== e.recipient) return true;
    if (!rules.acceptRoomState(room.state, incoming, e.sender)) return true;
    const stillMember = rules.isMember(incoming, room.myPubkey);
    await db.rooms.update(room.roomId, { state: incoming, status: stillMember ? room.status : 'left' });
    await this.replayParked();
    return true;
  }

  /** Try parked events again (called from inside the processing chain, so don't queue behind it). */
  private async replayParked() {
    const list = this.parked;
    this.parked = [];
    for (const e of list) { this.busy++; await this.process(e); }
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

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function waitFor(cond: () => boolean, maxMs: number): Promise<void> {
  const end = Date.now() + maxMs;
  while (!cond() && Date.now() < end) await sleep(200);
}
