// ---------------------------------------------------------------------------
// Pure permission and visibility rules. No Angular, no I/O: easy to test.
// Every device applies the same rules to incoming events, so a member who
// edits their app still cannot make other devices accept forbidden changes.
// ---------------------------------------------------------------------------
import {
  ChatMessage, Hex, LocalRoom, RoomGroup, RoomMember, RoomSettings, RoomState, RoomTemplate, Task,
} from './models';

export const DEFAULT_SETTINGS: RoomSettings = {
  membersCanCreateTasks: true,
  autoDeleteDoneAfterDays: 0,
  attachmentRetentionDays: 90,
  maxAttachmentMb: 20,
};

export function newRoomState(
  roomId: string, name: string, template: RoomTemplate, creator: RoomMember, groupId: () => string,
): RoomState {
  const g = (name: string, opts: Partial<RoomGroup> = {}): RoomGroup => ({
    id: groupId(), name, members: [], adminsCanRead: true, everyone: false, ...opts,
  });
  let groups: RoomGroup[];
  switch (template) {
    case 'family':
      groups = [
        g('Family', { everyone: true }),
        g('Boys'),
        g('Girls'),
        // Parents: only its members (the parents) can read it.
        g('Parents', { members: [creator.pubkey], adminsCanRead: false }),
      ];
      break;
    case 'workplace':
      groups = [g('Team', { everyone: true })];
      break;
    case 'friends':
      groups = [g('Friends', { everyone: true })];
      break;
    default:
      groups = [g('Everyone', { everyone: true })];
  }
  return {
    roomId, name, template, version: 1, updatedAt: Date.now(), updatedBy: creator.pubkey,
    members: [{ ...creator, isAdmin: true }], groups, settings: { ...DEFAULT_SETTINGS },
  };
}

// --- membership --------------------------------------------------------------

export const member = (s: RoomState, pk: Hex) => s.members.find(m => m.pubkey === pk);
export const isMember = (s: RoomState, pk: Hex) => !!member(s, pk);
export const isAdmin = (s: RoomState, pk: Hex) => !!member(s, pk)?.isAdmin;
export const admins = (s: RoomState) => s.members.filter(m => m.isAdmin).map(m => m.pubkey);
export const memberName = (s: RoomState | undefined, pk: Hex) =>
  (s && member(s, pk)?.name) || 'Unknown';

export function groupMembers(s: RoomState, g: RoomGroup): Hex[] {
  return g.everyone ? s.members.map(m => m.pubkey) : g.members.filter(pk => isMember(s, pk));
}

// --- conversations -------------------------------------------------------------

export const groupConversation = (groupId: string) => `group:${groupId}`;
export const dmConversation = (a: Hex, b: Hex) => `dm:${[a, b].sort().join(':')}`;

export function parseConversation(id: string):
  { kind: 'group'; groupId: string } | { kind: 'dm'; a: Hex; b: Hex } | null {
  const parts = id.split(':');
  if (parts[0] === 'group' && parts.length === 2) return { kind: 'group', groupId: parts[1] };
  if (parts[0] === 'dm' && parts.length === 3) return { kind: 'dm', a: parts[1], b: parts[2] };
  return null;
}

/** Everyone whose device receives (and can decrypt) messages of a conversation. */
export function conversationReaders(s: RoomState, conversationId: string): Hex[] {
  const c = parseConversation(conversationId);
  if (!c) return [];
  if (c.kind === 'dm') {
    // Direct messages are always private to the two people.
    return [c.a, c.b].filter(pk => isMember(s, pk));
  }
  const g = s.groups.find(x => x.id === c.groupId);
  if (!g) return [];
  const readers = new Set(groupMembers(s, g));
  if (g.adminsCanRead) admins(s).forEach(a => readers.add(a));
  return [...readers];
}

/** Members who can *write* in a conversation (admins reading a kids' group can also write). */
export const canPostIn = (s: RoomState, pk: Hex, conversationId: string) =>
  conversationReaders(s, conversationId).includes(pk);

/** True when admins read the chat without being members (shows a notice in the UI). */
export function adminsWatching(s: RoomState, conversationId: string): boolean {
  const c = parseConversation(conversationId);
  if (!c || c.kind !== 'group') return false;
  const g = s.groups.find(x => x.id === c.groupId);
  if (!g || g.everyone || !g.adminsCanRead) return false;
  const members = new Set(groupMembers(s, g));
  return admins(s).some(a => !members.has(a));
}

export function visibleGroups(s: RoomState, pk: Hex): RoomGroup[] {
  return s.groups.filter(g => conversationReaders(s, groupConversation(g.id)).includes(pk));
}

export function canAcceptMessage(s: RoomState, sender: Hex, m: ChatMessage): boolean {
  return m.author === sender && m.roomId === s.roomId && canPostIn(s, sender, m.conversationId);
}

// --- tasks -------------------------------------------------------------------------

/** Everyone who can see a task: admins, the creator, the assignee (or group) and the claimer. */
export function taskAudience(s: RoomState, t: Task): Hex[] {
  const out = new Set<Hex>(admins(s));
  out.add(t.createdBy);
  if (t.assignee.kind === 'member') out.add(t.assignee.id);
  else {
    const g = s.groups.find(x => x.id === t.assignee.id);
    if (g) groupMembers(s, g).forEach(pk => out.add(pk));
  }
  if (t.claimedBy) out.add(t.claimedBy);
  return [...out].filter(pk => isMember(s, pk));
}

export const canSeeTask = (s: RoomState, pk: Hex, t: Task) => taskAudience(s, t).includes(pk);

export const canCreateTask = (s: RoomState, pk: Hex) =>
  isMember(s, pk) && (s.settings.membersCanCreateTasks || isAdmin(s, pk));

/** Admins and the creator may change anything; the assignee may update progress. */
export function editLevel(s: RoomState, pk: Hex, t: Task): 'full' | 'progress' | 'none' {
  if (isAdmin(s, pk) || t.createdBy === pk) return 'full';
  if (canSeeTask(s, pk, t)) return 'progress';
  return 'none';
}

export const canDeleteTask = (s: RoomState, pk: Hex) => isAdmin(s, pk);

/**
 * Decide what to store when `incoming` arrives from `sender`.
 * Returns null to reject. Newest update wins; "progress" editors can only
 * change status, claim and attachments.
 */
export function mergeTask(
  s: RoomState, sender: Hex, existing: Task | undefined, incoming: Task, previousInSeries?: Task,
): Task | null {
  if (incoming.roomId !== s.roomId || incoming.updatedBy !== sender) return null;
  if (!existing) {
    if (canCreateTask(s, sender) && incoming.createdBy === sender) return incoming;
    // A recurring follow-up is created by whoever completed the previous one.
    const p = previousInSeries;
    const isFollowUp = !!p && incoming.id.startsWith(p.id.split(':')[0] + ':')
      && canSeeTask(s, sender, p) && incoming.createdBy === p.createdBy
      && incoming.title === p.title && incoming.assignee.id === p.assignee.id;
    return isFollowUp ? incoming : null;
  }
  if (incoming.updatedAt <= existing.updatedAt) return null; // older or same: keep ours
  const level = editLevel(s, sender, existing);
  if (level === 'none') return null;
  if (level === 'full') return { ...incoming, createdBy: existing.createdBy, createdAt: existing.createdAt };
  return {
    ...existing,
    status: incoming.status,
    claimedBy: incoming.claimedBy,
    attachments: incoming.attachments,
    updatedAt: incoming.updatedAt,
    updatedBy: sender,
  };
}

// --- recurring tasks ------------------------------------------------------------------

export function nextDueDate(due: string | undefined, r: Task['recurrence']): string | undefined {
  if (r === 'NONE') return undefined;
  // Work in UTC on the calendar date only, so the result is the same in every time zone.
  const today = new Date().toLocaleDateString('en-CA'); // local yyyy-mm-dd
  const d = new Date((due || today) + 'T00:00:00Z');
  if (r === 'DAILY') d.setUTCDate(d.getUTCDate() + 1);
  if (r === 'WEEKLY') d.setUTCDate(d.getUTCDate() + 7);
  if (r === 'MONTHLY') d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

/** The next occurrence gets a predictable id, so two devices never create it twice. */
export function nextOccurrence(t: Task, by: Hex, now: number): Task | null {
  const due = nextDueDate(t.dueDate, t.recurrence);
  if (!due) return null;
  const series = t.id.split(':')[0];
  return {
    ...t, id: `${series}:${due}`, dueDate: due, status: 'TODO', claimedBy: undefined,
    attachments: [], createdAt: now, updatedAt: now, updatedBy: by, deleted: false,
  };
}

// --- room state ------------------------------------------------------------------------

/** Accept a new room record only from a current admin, and only if it is newer. */
export function acceptRoomState(current: RoomState | undefined, incoming: RoomState, sender: Hex): boolean {
  if (incoming.updatedBy !== sender) return false;
  if (!incoming.members.some(m => m.isAdmin)) return false;
  if (!current) return isAdmin(incoming, sender);
  if (incoming.roomId !== current.roomId) return false;
  if (incoming.version <= current.version) return false;
  return isAdmin(current, sender);
}

// --- dashboard ---------------------------------------------------------------------------

const PRIORITY_ORDER = { HIGH: 0, NORMAL: 1, LOW: 2 } as const;

/** Sort open tasks: high priority first, then by due date (no date last). */
export function sortOpenTasks(list: Task[]): Task[] {
  return [...list].sort((a, b) =>
    PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
}

/**
 * "My tasks": not done, and assigned to me, to a group of mine that nobody has
 * claimed yet, or claimed by me.
 */
export function myOpenTasks(s: RoomState, me: Hex, tasks: Task[]): Task[] {
  const myGroups = new Set(s.groups.filter(g => groupMembers(s, g).includes(me)).map(g => g.id));
  return sortOpenTasks(tasks.filter(t => !t.deleted && t.roomId === s.roomId && t.status !== 'DONE' && canSeeTask(s, me, t) && (
    (t.assignee.kind === 'member' && t.assignee.id === me) ||
    (t.assignee.kind === 'group' && myGroups.has(t.assignee.id) && (!t.claimedBy || t.claimedBy === me)) ||
    t.claimedBy === me)));
}

export const isOverdue = (t: Task, today = new Date().toLocaleDateString('en-CA')) =>
  !!t.dueDate && t.status !== 'DONE' && t.dueDate < today;

export interface UnreadChat { conversationId: string; count: number; last: ChatMessage; }

/** Chats I can read that have messages from others newer than what I've seen; newest first. */
export function unreadChats(s: RoomState, me: Hex, messages: ChatMessage[], readAt: LocalRoom['readAt'] = {}): UnreadChat[] {
  const byConv = new Map<string, UnreadChat>();
  for (const m of messages) {
    if (m.roomId !== s.roomId || m.author === me) continue;
    if (m.createdAt <= (readAt[m.conversationId] ?? 0)) continue;
    if (!conversationReaders(s, m.conversationId).includes(me)) continue;
    const u = byConv.get(m.conversationId);
    if (!u) byConv.set(m.conversationId, { conversationId: m.conversationId, count: 1, last: m });
    else { u.count++; if (m.createdAt > u.last.createdAt) u.last = m; }
  }
  return [...byConv.values()].sort((a, b) => b.last.createdAt - a.last.createdAt);
}

/** One line describing a message, for lists ("📷 Photo", "🎤 Voice message", ...). */
export function messagePreview(m: ChatMessage): string {
  if (m.text) return m.text;
  if (m.callLink) return '📞 Call';
  const a = m.attachments[0];
  if (!a) return '';
  if (a.kind === 'voice') return '🎤 Voice message';
  if (a.kind === 'image') return '📷 Photo';
  return '📎 ' + a.name;
}
