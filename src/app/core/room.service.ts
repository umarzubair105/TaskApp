import { Injectable, inject } from '@angular/core';
import { nip19 } from 'nostr-tools';
import { db } from './db';
import { IdentityService, uid } from './identity.service';
import { Hex, LocalRoom, RoomGroup, RoomState, RoomTemplate } from './models';
import * as rules from './rules';
import { SyncService } from './sync.service';

export interface JoinCode { pubkey: Hex; name: string; }

/** Creating rooms, pairing members, groups and roles. */
@Injectable({ providedIn: 'root' })
export class RoomService {
  private identity = inject(IdentityService);
  private sync = inject(SyncService);

  // --- rooms -------------------------------------------------------------------------------

  async createRoom(name: string, template: RoomTemplate): Promise<LocalRoom> {
    const keyIndex = await this.identity.allocateKeyIndex();
    const { pk } = this.identity.key(keyIndex);
    const roomId = uid();
    const state = rules.newRoomState(roomId, name.trim(), template, {
      pubkey: pk, name: this.identity.displayName(), isAdmin: true, joinedAt: Date.now(),
    }, uid);
    const room: LocalRoom = { roomId, keyIndex, myPubkey: pk, status: 'active', state, lastSync: 0, unread: 0 };
    await db.rooms.put(room);
    // a copy for my own room key, and a note for my other devices (same 12 words)
    await this.sync.queue(roomId, { type: 'room.state', state }, [pk]);
    await this.sync.announce({ index: keyIndex, purpose: 'room', roomId });
    await this.sync.resubscribe();
    return room;
  }

  async room(roomId: string): Promise<LocalRoom> {
    const r = await db.rooms.get(roomId);
    if (!r?.state) throw new Error('Room not found');
    return r;
  }

  private async change(roomId: string, mutate: (s: RoomState, me: Hex) => Partial<RoomState>) {
    const room = await this.room(roomId);
    const s = room.state!;
    if (!rules.isAdmin(s, room.myPubkey)) throw new Error('Only admins can change the room');
    const next = this.sync.bump(s, room.myPubkey, mutate(s, room.myPubkey));
    await this.sync.publishRoomState(room, next, s);
  }

  rename(roomId: string, name: string) {
    return this.change(roomId, () => ({ name: name.trim() }));
  }

  updateSettings(roomId: string, patch: Partial<RoomState['settings']>) {
    return this.change(roomId, s => ({ settings: { ...s.settings, ...patch } }));
  }

  /** Leave a room (members) – the admins' devices remove us from the room record. */
  async leave(roomId: string): Promise<void> {
    const room = await this.room(roomId);
    const admins = rules.admins(room.state!);
    await this.sync.queue(roomId, { type: 'room.leave', roomId }, admins);
    await db.rooms.update(roomId, { status: 'left' });
    await this.sync.announce({ index: room.keyIndex, purpose: 'left', roomId });
  }

  /** Delete a room (admins): removes every other member, then the room on this device. */
  async deleteRoom(roomId: string): Promise<void> {
    await this.change(roomId, (s, me) => ({
      members: s.members.filter(m => m.pubkey === me),
      groups: s.groups.map(g => ({ ...g, members: g.members.filter(m => m === me) })),
    }));
    await this.sync.flush();
    const room = await this.room(roomId);
    await this.sync.announce({ index: room.keyIndex, purpose: 'left', roomId });
    await db.transaction('rw', [db.rooms, db.tasks, db.messages], async () => {
      await db.rooms.update(roomId, { status: 'left' });
      await db.tasks.where('roomId').equals(roomId).delete();
      await db.messages.where('roomId').equals(roomId).delete();
    });
  }

  // --- pairing -----------------------------------------------------------------------------

  /**
   * Member side: create a fresh key for joining a room and return the code to
   * show as a QR code or share as a link. Reuses an unanswered one if present.
   */
  async myJoinCode(): Promise<JoinCode> {
    const existing = await db.pendingJoins.orderBy('keyIndex').last();
    if (existing) return { pubkey: existing.pubkey, name: existing.name };
    const keyIndex = await this.identity.allocateKeyIndex();
    const { pk } = this.identity.key(keyIndex);
    const name = this.identity.displayName();
    await db.pendingJoins.put({ keyIndex, pubkey: pk, name, createdAt: Date.now() });
    await this.sync.announce({ index: keyIndex, purpose: 'join', name });
    await this.sync.resubscribe();
    return { pubkey: pk, name };
  }

  /** Start over with a new join code (e.g. after joining a room, to join another one). */
  async newJoinCode(): Promise<JoinCode> {
    for (const old of await db.pendingJoins.toArray()) {
      await this.sync.announce({ index: old.keyIndex, purpose: 'left' });
    }
    await db.pendingJoins.clear();
    return this.myJoinCode();
  }

  encodeJoinCode(c: JoinCode): string {
    return `familytasks:join?pk=${nip19.npubEncode(c.pubkey)}&name=${encodeURIComponent(c.name)}`;
  }

  /** A link that opens the app's "add member" screen (the part after # never reaches the server). */
  joinLink(c: JoinCode): string {
    const base = location.origin + location.pathname.replace(/index\.html$/, '');
    return `${base}#/add?pk=${nip19.npubEncode(c.pubkey)}&name=${encodeURIComponent(c.name)}`;
  }

  /** Read a scanned QR code, a pasted link or a bare npub. */
  parseJoinCode(text: string): JoinCode {
    const t = text.trim();
    const m = t.match(/(npub1[02-9ac-hj-np-z]+)/);
    if (!m) throw new Error('This is not a join code.');
    const decoded = nip19.decode(m[1]);
    if (decoded.type !== 'npub') throw new Error('This is not a join code.');
    const nameMatch = t.match(/[?&]name=([^&]*)/);
    return { pubkey: decoded.data as string, name: nameMatch ? decodeURIComponent(nameMatch[1]) : 'New member' };
  }

  /** Admin side: add a scanned member and put them in the chosen groups. */
  async addMember(roomId: string, code: JoinCode, groupIds: string[], makeAdmin = false): Promise<void> {
    await this.change(roomId, s => {
      if (rules.isMember(s, code.pubkey)) throw new Error(`${code.name} is already in this room.`);
      return {
        members: [...s.members, { pubkey: code.pubkey, name: code.name, isAdmin: makeAdmin, joinedAt: Date.now() }],
        groups: s.groups.map(g => groupIds.includes(g.id) && !g.everyone
          ? { ...g, members: [...g.members, code.pubkey] } : g),
      };
    });
  }

  async removeMember(roomId: string, pubkey: Hex): Promise<void> {
    await this.change(roomId, (s, me) => {
      if (pubkey === me) throw new Error('Use "Leave room" to remove yourself.');
      return {
        members: s.members.filter(m => m.pubkey !== pubkey),
        groups: s.groups.map(g => ({ ...g, members: g.members.filter(m => m !== pubkey) })),
      };
    });
  }

  setAdmin(roomId: string, pubkey: Hex, isAdmin: boolean) {
    return this.change(roomId, s => {
      const next = s.members.map(m => m.pubkey === pubkey ? { ...m, isAdmin } : m);
      if (!next.some(m => m.isAdmin)) throw new Error('A room needs at least one admin.');
      return { members: next };
    });
  }

  renameMember(roomId: string, pubkey: Hex, name: string) {
    return this.change(roomId, s => ({
      members: s.members.map(m => m.pubkey === pubkey ? { ...m, name: name.trim() } : m),
    }));
  }

  /** Member side: accept or decline an invitation. */
  async acceptInvitation(roomId: string): Promise<void> {
    const room = await this.room(roomId);
    await db.rooms.update(roomId, { status: 'active' });
    // my other devices mark the room as joined too
    await this.sync.announce({ index: room.keyIndex, purpose: 'room', roomId });
    await this.sync.resubscribe();
  }

  async declineInvitation(roomId: string): Promise<void> {
    const room = await this.room(roomId);
    await this.sync.queue(roomId, { type: 'room.leave', roomId }, rules.admins(room.state!));
    await db.rooms.update(roomId, { status: 'left' });
    await this.sync.announce({ index: room.keyIndex, purpose: 'left', roomId });
  }

  // --- groups ------------------------------------------------------------------------------

  addGroup(roomId: string, name: string, adminsCanRead: boolean) {
    const g: RoomGroup = { id: uid(), name: name.trim(), members: [], adminsCanRead, everyone: false };
    return this.change(roomId, s => ({ groups: [...s.groups, g] }));
  }

  updateGroup(roomId: string, groupId: string, patch: Partial<Pick<RoomGroup, 'name' | 'adminsCanRead' | 'members'>>) {
    return this.change(roomId, s => ({
      groups: s.groups.map(g => g.id === groupId ? { ...g, ...patch } : g),
    }));
  }

  removeGroup(roomId: string, groupId: string) {
    return this.change(roomId, s => {
      if (s.groups.find(g => g.id === groupId)?.everyone) throw new Error('The main group cannot be removed.');
      return { groups: s.groups.filter(g => g.id !== groupId) };
    });
  }

  setMemberGroups(roomId: string, pubkey: Hex, groupIds: string[]) {
    return this.change(roomId, s => ({
      groups: s.groups.map(g => {
        if (g.everyone) return g;
        const has = g.members.includes(pubkey);
        const want = groupIds.includes(g.id);
        if (has === want) return g;
        return { ...g, members: want ? [...g.members, pubkey] : g.members.filter(m => m !== pubkey) };
      }),
    }));
  }

  async markRead(roomId: string) {
    await db.rooms.update(roomId, { unread: 0 });
  }
}
