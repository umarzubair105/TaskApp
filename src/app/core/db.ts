import Dexie, { Table } from 'dexie';
import {
  CachedBlob, ChatMessage, LocalRoom, OutboxItem, Task, TaskComment, TaskHistoryEntry,
} from './models';

/** A key generated for joining a room, waiting for an admin to add it. */
export interface PendingJoin {
  keyIndex: number;
  pubkey: string;
  name: string;
  createdAt: number;
}

export interface KV { key: string; value: unknown; }

/**
 * Local database (IndexedDB through Dexie). Everything the app shows comes
 * from here; the network only ever adds or changes rows.
 */
export class AppDb extends Dexie {
  kv!: Table<KV, string>;
  rooms!: Table<LocalRoom, string>;
  pendingJoins!: Table<PendingJoin, number>;
  tasks!: Table<Task, string>;
  comments!: Table<TaskComment, string>;
  history!: Table<TaskHistoryEntry, string>;
  messages!: Table<ChatMessage, string>;
  outbox!: Table<OutboxItem, number>;
  blobs!: Table<CachedBlob, string>;
  seen!: Table<{ id: string; at: number }, string>;

  constructor(name = 'familytasks') {
    super(name);
    this.version(1).stores({
      kv: 'key',
      rooms: 'roomId, status',
      pendingJoins: 'keyIndex, pubkey',
      tasks: 'id, roomId, status, updatedAt, [roomId+status]',
      comments: 'id, taskId, createdAt',
      history: 'id, taskId, at',
      messages: 'id, roomId, conversationId, createdAt, [conversationId+createdAt]',
      outbox: '++id, roomId, createdAt',
      blobs: 'sha256',
      seen: 'id, at',
    });
  }

  async getKv<T>(key: string): Promise<T | undefined> {
    return (await this.kv.get(key))?.value as T | undefined;
  }

  async setKv(key: string, value: unknown): Promise<void> {
    await this.kv.put({ key, value });
  }
}

export const db = new AppDb();
