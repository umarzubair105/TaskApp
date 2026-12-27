import { Injectable, inject } from '@angular/core';
import { ConfigService } from './config.service';
import { db } from './db';
import { uid } from './identity.service';
import { AttachmentRef, ChatMessage, Hex, RoomState } from './models';
import { RoomService } from './room.service';
import * as rules from './rules';
import { SyncService } from './sync.service';

export interface Conversation {
  id: string;
  title: string;
  kind: 'group' | 'dm';
  watchedByAdmins: boolean;   // "Parents can see this chat"
}

@Injectable({ providedIn: 'root' })
export class ChatService {
  private sync = inject(SyncService);
  private rooms = inject(RoomService);
  private config = inject(ConfigService);

  /** Group chats I can read, then a direct chat with every other member. */
  conversations(s: RoomState, me: Hex): Conversation[] {
    const groups = rules.visibleGroups(s, me).map(g => ({
      id: rules.groupConversation(g.id),
      title: g.name,
      kind: 'group' as const,
      watchedByAdmins: rules.adminsWatching(s, rules.groupConversation(g.id)) && !rules.isAdmin(s, me),
    }));
    const dms = s.members.filter(m => m.pubkey !== me).map(m => ({
      id: rules.dmConversation(me, m.pubkey), title: m.name, kind: 'dm' as const, watchedByAdmins: false,
    }));
    return [...groups, ...dms];
  }

  title(s: RoomState, me: Hex, conversationId: string): string {
    return this.conversations(s, me).find(c => c.id === conversationId)?.title ?? 'Chat';
  }

  async send(roomId: string, conversationId: string, text: string, attachments: AttachmentRef[] = [], callLink?: string) {
    const room = await this.rooms.room(roomId);
    const s = room.state!;
    if (!rules.canPostIn(s, room.myPubkey, conversationId)) throw new Error('You are not in this chat.');
    const message: ChatMessage = {
      id: uid(), roomId, conversationId, author: room.myPubkey, text: text.trim(),
      attachments, callLink, createdAt: Date.now(),
    };
    await db.messages.put(message);
    await this.sync.queue(roomId, { type: 'chat.message', message }, rules.conversationReaders(s, conversationId));
    return message;
  }

  /** Remember that I've seen this chat up to `upTo` (on this device). */
  async markRead(roomId: string, conversationId: string, upTo: number): Promise<void> {
    await db.transaction('rw', db.rooms, async () => {
      const room = await db.rooms.get(roomId);
      if (!room) return;
      const readAt = { ...(room.readAt ?? {}) };
      if ((readAt[conversationId] ?? 0) >= upTo) return;
      readAt[conversationId] = upTo;
      await db.rooms.update(roomId, { readAt });
    });
  }

  /** Start a call: create a hard-to-guess Jitsi room and post its link in the chat. */
  async startCall(roomId: string, conversationId: string, video: boolean) {
    const name = 'ft-' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    const base = this.config.config().jitsiServer.replace(/\/$/, '');
    const link = `${base}/${name}${video ? '' : '#config.startWithVideoMuted=true'}`;
    await this.send(roomId, conversationId, video ? '📹 Video call — tap to join' : '📞 Voice call — tap to join', [], link);
    return link;
  }
}
