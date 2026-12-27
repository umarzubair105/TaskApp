// ---------------------------------------------------------------------------
// Data model for the Family Task App.
// A Room is the top level (Family, Workplace, Friends ...). Everything else
// (members, groups, tasks, chats) lives inside exactly one room.
// ---------------------------------------------------------------------------

export type Hex = string; // 64-char hex public key

export type RoomTemplate = 'family' | 'workplace' | 'friends' | 'blank';

export interface RoomMember {
  pubkey: Hex;          // the member's key *for this room*
  name: string;
  isAdmin: boolean;
  joinedAt: number;
}

export interface RoomGroup {
  id: string;
  name: string;
  members: Hex[];       // explicit members of the group
  /** true = room admins can read this group's chat even if they are not members */
  adminsCanRead: boolean;
  /** true = every room member is automatically in this group (e.g. "Family") */
  everyone: boolean;
}

export interface RoomSettings {
  membersCanCreateTasks: boolean;
  /** delete completed tasks automatically after N days (0 = never) */
  autoDeleteDoneAfterDays: number;
  /** attachments older than N days are removed unless pinned to a task (0 = never) */
  attachmentRetentionDays: number;
  maxAttachmentMb: number;
}

/** The authoritative room record. Only admins may publish a new version. */
export interface RoomState {
  roomId: string;
  name: string;
  template: RoomTemplate;
  version: number;      // increases on every change
  updatedAt: number;
  updatedBy: Hex;
  members: RoomMember[];
  groups: RoomGroup[];
  settings: RoomSettings;
}

/** Local-only information about a room on this device. */
export interface LocalRoom {
  roomId: string;
  keyIndex: number;     // account index used to derive my key for this room
  myPubkey: Hex;
  status: 'pending' | 'active' | 'left';
  /** while pending: who invited us and the check code to compare */
  invitedBy?: Hex;
  state?: RoomState;
  lastSync: number;     // unix seconds
  unread: number;
  /** per chat: time (ms) of the newest message I have seen on this device */
  readAt?: Record<string, number>;
}

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';
export type TaskPriority = 'LOW' | 'NORMAL' | 'HIGH';
export type Recurrence = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';

/** A task can be assigned to one person or to a whole group. */
export interface Assignee {
  kind: 'member' | 'group';
  id: string;           // pubkey or group id
}

export interface Task {
  id: string;
  roomId: string;
  title: string;
  description: string;
  assignee: Assignee;
  /** for group tasks: who said "I'll do it" */
  claimedBy?: Hex;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate?: string;     // ISO date (yyyy-mm-dd)
  recurrence: Recurrence;
  createdBy: Hex;
  createdAt: number;
  updatedAt: number;
  updatedBy: Hex;
  /** set when the task was created from a chat message */
  source?: { conversationId: string; private: boolean };
  attachments: AttachmentRef[];
  deleted?: boolean;
}

export interface TaskComment {
  id: string;
  taskId: string;
  roomId: string;
  author: Hex;
  text: string;
  attachments: AttachmentRef[];
  createdAt: number;
}

export interface TaskHistoryEntry {
  id: string;
  taskId: string;
  roomId: string;
  by: Hex;
  at: number;
  change: string;       // human readable, e.g. "Status: To do → Done"
}

/** conversationId: "group:<groupId>" or "dm:<pubkeyA>:<pubkeyB>" (sorted) */
export interface ChatMessage {
  id: string;
  roomId: string;
  conversationId: string;
  author: Hex;
  text: string;
  attachments: AttachmentRef[];
  callLink?: string;
  createdAt: number;
}

export type AttachmentKind = 'image' | 'file' | 'voice';

/** Points to an encrypted blob on a Blossom server. */
export interface AttachmentRef {
  id: string;
  kind: AttachmentKind;
  name: string;
  mime: string;
  size: number;
  durationSec?: number; // voice messages
  sha256: string;       // hash of the *encrypted* blob = Blossom id
  url: string;          // download URL
  key: string;          // base64 AES-256-GCM key (travels only inside encrypted events)
  iv: string;           // base64 IV
}

/** Decrypted blobs cached on the device. */
export interface CachedBlob {
  sha256: string;
  blob: Blob;
  savedAt: number;
}

/** Changes waiting to be delivered (offline outbox). */
export interface OutboxItem {
  id?: number;
  roomId: string;
  payload: AppEvent;
  recipients: Hex[];
  createdAt: number;
  attempts: number;
}

// ---------------------------------------------------------------------------
// Wire protocol: the JSON inside every encrypted (gift-wrapped) event.
// ---------------------------------------------------------------------------
/** A note from one of my devices to my other devices (sent to my home key only). */
export interface SelfKeyEntry {
  index: number;                   // key index
  purpose: 'room' | 'join' | 'left';
  roomId?: string;
  name?: string;                   // name shown on a join code
  at: number;                      // when this was decided (newest wins)
}

/** Outbox items for my own devices use this instead of a room id. */
export const SELF_ROOM = '__self__';

export type AppEvent =
  | { type: 'self.keys'; entries: SelfKeyEntry[] }
  | { type: 'room.state'; state: RoomState }
  | { type: 'room.leave'; roomId: string }
  | { type: 'task.upsert'; task: Task; change?: string }
  | { type: 'task.delete'; roomId: string; taskIds: string[] }
  | { type: 'task.comment'; comment: TaskComment }
  | { type: 'chat.message'; message: ChatMessage };

export const APP_EVENT_KIND = 7301; // kind of the inner (rumor) event
