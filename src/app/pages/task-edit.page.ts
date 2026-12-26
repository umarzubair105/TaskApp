import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonLabel, IonList, IonListHeader,
  IonSelect, IonSelectOption, IonTextarea, IonTitle, IonToolbar,
} from '@ionic/angular';
import { db } from '../core/db';
import { AttachmentRef, ChatMessage, LocalRoom, Recurrence, Task, TaskPriority } from '../core/models';
import { TaskService } from '../core/task.service';
import { AttachBarComponent } from '../shared/attach-bar.component';
import { AttachmentViewComponent } from '../shared/attachment-view.component';
import { live } from '../shared/live';
import { UiService } from '../shared/ui.service';

@Component({
  selector: 'app-task-edit',
  imports: [FormsModule, AttachBarComponent, AttachmentViewComponent, IonBackButton, IonButton, IonButtons, IonContent,
    IonHeader, IonInput, IonItem, IonLabel, IonList, IonListHeader, IonSelect, IonSelectOption, IonTextarea, IonTitle,
    IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button [defaultHref]="'/room/' + roomId" /></ion-buttons>
        <ion-title>{{ existing() ? 'Edit task' : 'New task' }}</ion-title>
        <ion-buttons slot="end"><ion-button strong (click)="save()" [disabled]="!title.trim()">Save</ion-button></ion-buttons>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-list>
        <ion-item><ion-input label="Title" labelPlacement="stacked" [(ngModel)]="title" placeholder="e.g. Buy groceries" /></ion-item>
        <ion-item><ion-textarea label="Details" labelPlacement="stacked" [(ngModel)]="description" autoGrow /></ion-item>
        <ion-item>
          <ion-select label="Assign to" [(ngModel)]="assigneeKey" interface="action-sheet">
            @for (m of s()?.members ?? []; track m.pubkey) {
              <ion-select-option [value]="'member:' + m.pubkey">{{ m.name }}{{ m.pubkey === me() ? ' (me)' : '' }}</ion-select-option>
            }
            @for (g of s()?.groups ?? []; track g.id) {
              <ion-select-option [value]="'group:' + g.id">{{ g.name }} (anyone in group)</ion-select-option>
            }
          </ion-select>
        </ion-item>
        <ion-item>
          <ion-select label="Priority" [(ngModel)]="priority">
            <ion-select-option value="LOW">Low</ion-select-option>
            <ion-select-option value="NORMAL">Normal</ion-select-option>
            <ion-select-option value="HIGH">High</ion-select-option>
          </ion-select>
        </ion-item>
        <ion-item><ion-input label="Due date" labelPlacement="stacked" type="date" [(ngModel)]="dueDate" /></ion-item>
        <ion-item>
          <ion-select label="Repeat" [(ngModel)]="recurrence">
            <ion-select-option value="NONE">Does not repeat</ion-select-option>
            <ion-select-option value="DAILY">Every day</ion-select-option>
            <ion-select-option value="WEEKLY">Every week</ion-select-option>
            <ion-select-option value="MONTHLY">Every month</ion-select-option>
          </ion-select>
        </ion-item>
      </ion-list>
      <ion-list>
        <ion-list-header>
          <ion-label>Attachments</ion-label>
          <app-attach-bar [roomId]="roomId" (attached)="attachments.set([...attachments(), ...$event])" />
        </ion-list-header>
        @for (a of attachments(); track a.id) {
          <ion-item><app-attachment [ref]="a" /><ion-button slot="end" fill="clear" color="medium" (click)="remove(a)">Remove</ion-button></ion-item>
        }
      </ion-list>
      @if (fromMessage()?.conversationId?.startsWith('dm:')) {
        <p class="ion-padding muted">Created from a private chat. The chat itself stays private; only this task is shared.</p>
      }
    </ion-content>
  `,
})
export class TaskEditPage implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private tasks = inject(TaskService);
  private ui = inject(UiService);
  readonly roomId = this.route.snapshot.paramMap.get('roomId')!;
  private taskId = this.route.snapshot.paramMap.get('taskId');

  private room = live(() => db.rooms.get(this.roomId), undefined as LocalRoom | undefined);
  readonly s = computed(() => this.room()?.state);
  readonly me = computed(() => this.room()?.myPubkey ?? '');
  readonly existing = signal<Task | undefined>(undefined);
  readonly fromMessage = signal<ChatMessage | undefined>(undefined);
  readonly attachments = signal<AttachmentRef[]>([]);

  title = '';
  description = '';
  assigneeKey = '';
  priority: TaskPriority = 'NORMAL';
  dueDate = '';
  recurrence: Recurrence = 'NONE';

  async ngOnInit() {
    const room = await db.rooms.get(this.roomId);
    this.assigneeKey = 'member:' + (room?.myPubkey ?? '');
    if (this.taskId) {
      const t = await db.tasks.get(this.taskId);
      if (!t) return;
      this.existing.set(t);
      this.title = t.title;
      this.description = t.description;
      this.assigneeKey = `${t.assignee.kind}:${t.assignee.id}`;
      this.priority = t.priority;
      this.dueDate = t.dueDate ?? '';
      this.recurrence = t.recurrence;
      this.attachments.set(t.attachments);
    }
    const msgId = this.route.snapshot.queryParamMap.get('fromMessage');
    if (msgId) {
      const m = await db.messages.get(msgId);
      if (m) {
        this.fromMessage.set(m);
        this.title = m.text.slice(0, 80);
        if (!m.conversationId.startsWith('dm:')) this.attachments.set(m.attachments);
        if (m.author !== room?.myPubkey) this.assigneeKey = 'member:' + m.author;
      }
    }
  }

  remove(a: AttachmentRef) { this.attachments.set(this.attachments().filter(x => x.id !== a.id)); }

  async save() {
    const [kind, id] = this.assigneeKey.split(':') as ['member' | 'group', string];
    const input = {
      title: this.title, description: this.description, assignee: { kind, id }, priority: this.priority,
      recurrence: this.recurrence, dueDate: this.dueDate || undefined, attachments: this.attachments(),
    };
    const t = this.existing();
    const done = await this.ui.run(async () => {
      if (t) await this.tasks.update(t, input, 'Edited the task');
      else {
        const m = this.fromMessage();
        if (m) await this.tasks.createFromMessage(this.roomId, m, input);
        else await this.tasks.create(this.roomId, input);
      }
      return true;
    });
    if (done) await this.router.navigate(['/room', this.roomId], { replaceUrl: true });
  }
}

