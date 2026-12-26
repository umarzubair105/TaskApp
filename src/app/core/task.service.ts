import { Injectable, inject } from '@angular/core';
import { db } from './db';
import { uid } from './identity.service';
import { AttachmentRef, ChatMessage, Hex, Task, TaskStatus } from './models';
import { RoomService } from './room.service';
import * as rules from './rules';
import { SyncService } from './sync.service';

export const STATUS_LABEL: Record<TaskStatus, string> = {
  TODO: 'To do', IN_PROGRESS: 'In progress', DONE: 'Done',
};

export type NewTask = Pick<Task, 'title' | 'description' | 'assignee' | 'priority' | 'recurrence'>
  & Partial<Pick<Task, 'dueDate' | 'attachments' | 'source'>>;

@Injectable({ providedIn: 'root' })
export class TaskService {
  private sync = inject(SyncService);
  private rooms = inject(RoomService);

  async create(roomId: string, input: NewTask): Promise<Task> {
    const room = await this.rooms.room(roomId);
    const s = room.state!;
    const me = room.myPubkey;
    if (!rules.canCreateTask(s, me)) throw new Error('Only admins can create tasks in this room.');
    const now = Date.now();
    const task: Task = {
      id: uid(), roomId, title: input.title.trim(), description: input.description?.trim() ?? '',
      assignee: input.assignee, status: 'TODO', priority: input.priority, dueDate: input.dueDate || undefined,
      recurrence: input.recurrence, createdBy: me, createdAt: now, updatedAt: now, updatedBy: me,
      source: input.source, attachments: input.attachments ?? [],
    };
    await this.save(roomId, me, task, undefined, 'Created');
    return task;
  }

  /** Create a task from a chat message. A private chat is only referenced, never copied. */
  async createFromMessage(roomId: string, m: ChatMessage, input: NewTask): Promise<Task> {
    const isPrivate = m.conversationId.startsWith('dm:');
    return this.create(roomId, {
      ...input,
      description: input.description || (isPrivate ? '' : m.text),
      attachments: isPrivate ? [] : m.attachments,
      source: { conversationId: m.conversationId, private: isPrivate },
    });
  }

  async update(task: Task, patch: Partial<Task>, change: string): Promise<void> {
    const room = await this.rooms.room(task.roomId);
    const s = room.state!;
    const me = room.myPubkey;
    const level = rules.editLevel(s, me, task);
    if (level === 'none') throw new Error('You cannot change this task.');
    const allowed: Partial<Task> = level === 'full' ? patch : {
      status: patch.status ?? task.status,
      claimedBy: 'claimedBy' in patch ? patch.claimedBy : task.claimedBy,
      attachments: patch.attachments ?? task.attachments,
    };
    const next: Task = { ...task, ...allowed, updatedAt: Math.max(Date.now(), task.updatedAt + 1), updatedBy: me };
    await this.save(task.roomId, me, next, task, change);

    // Recurring task completed: create the next occurrence.
    if (task.status !== 'DONE' && next.status === 'DONE') {
      const follow = rules.nextOccurrence(next, me, Date.now());
      if (follow && !(await db.tasks.get(follow.id))) {
        await this.save(task.roomId, me, follow, undefined, `Repeats ${next.recurrence.toLowerCase()}: next due ${follow.dueDate}`);
      }
    }
  }

  setStatus(task: Task, status: TaskStatus) {
    return this.update(task, { status }, `Status: ${STATUS_LABEL[task.status]} → ${STATUS_LABEL[status]}`);
  }

  /** "I'll do it" for a task assigned to a group. */
  async claim(task: Task, claim: boolean) {
    const room = await this.rooms.room(task.roomId);
    return this.update(task, { claimedBy: claim ? room.myPubkey : undefined },
      claim ? 'Claimed the task' : 'Released the task');
  }

  async addAttachments(task: Task, refs: AttachmentRef[]) {
    return this.update(task, { attachments: [...task.attachments, ...refs] },
      `Added ${refs.length === 1 ? refs[0].kind : refs.length + ' attachments'}`);
  }

  async comment(task: Task, text: string, attachments: AttachmentRef[] = []): Promise<void> {
    const room = await this.rooms.room(task.roomId);
    const comment = {
      id: uid(), taskId: task.id, roomId: task.roomId, author: room.myPubkey,
      text: text.trim(), attachments, createdAt: Date.now(),
    };
    await db.comments.put(comment);
    await this.sync.queue(task.roomId, { type: 'task.comment', comment }, rules.taskAudience(room.state!, task));
  }

  /** Admins only. The delete is sent to every member, because any of them may hold a copy. */
  async delete(roomId: string, taskIds: string[]): Promise<void> {
    if (taskIds.length === 0) return;
    const room = await this.rooms.room(roomId);
    const s = room.state!;
    if (!rules.canDeleteTask(s, room.myPubkey)) throw new Error('Only admins can delete tasks.');
    await this.sync.deleteTasksLocally(taskIds);
    await this.sync.queue(roomId, { type: 'task.delete', roomId, taskIds }, s.members.map(m => m.pubkey));
  }

  /** Bulk delete: completed tasks not updated for N days (optionally for one person or group). */
  async doneOlderThan(roomId: string, days: number, assigneeId?: string): Promise<Task[]> {
    const cutoff = Date.now() - days * 86_400_000;
    return db.tasks.where('[roomId+status]').equals([roomId, 'DONE'])
      .filter(t => t.updatedAt < cutoff && (!assigneeId || t.assignee.id === assigneeId)).toArray();
  }

  /** Run on start: admins apply the room's automatic clean-up rule. */
  async autoCleanup(): Promise<void> {
    for (const room of await db.rooms.where('status').equals('active').toArray()) {
      const s = room.state;
      if (!s || !rules.isAdmin(s, room.myPubkey) || s.settings.autoDeleteDoneAfterDays <= 0) continue;
      const old = await this.doneOlderThan(room.roomId, s.settings.autoDeleteDoneAfterDays);
      await this.delete(room.roomId, old.map(t => t.id));
    }
  }

  private async save(roomId: string, me: Hex, task: Task, previous: Task | undefined, change: string) {
    const room = await this.rooms.room(roomId);
    const s = room.state!;
    await db.transaction('rw', db.tasks, db.history, async () => {
      await db.tasks.put(task);
      await db.history.put({ id: uid(), taskId: task.id, roomId, by: me, at: task.updatedAt, change });
    });
    // Old and new audience: a reassigned person still learns the task moved away.
    const recipients = new Set(rules.taskAudience(s, task));
    if (previous) rules.taskAudience(s, previous).forEach(pk => recipients.add(pk));
    await this.sync.queue(roomId, { type: 'task.upsert', task, change }, [...recipients]);
  }
}
