import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonFooter, IonHeader, IonIcon, IonInput, IonItem, IonLabel,
  IonList, IonListHeader, IonNote, IonSegment, IonSegmentButton, IonTitle, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { createOutline, handRightOutline, sendOutline, trashOutline } from 'ionicons/icons';
import { db } from '../core/db';
import { AttachmentRef, LocalRoom, Task, TaskComment, TaskHistoryEntry, TaskStatus } from '../core/models';
import * as rules from '../core/rules';
import { STATUS_LABEL, TaskService } from '../core/task.service';
import { AttachBarComponent } from '../shared/attach-bar.component';
import { AttachmentViewComponent } from '../shared/attachment-view.component';
import { live } from '../shared/live';
import { UiService } from '../shared/ui.service';

@Component({
  selector: 'app-task-detail',
  imports: [DatePipe, FormsModule, RouterLink, AttachBarComponent, AttachmentViewComponent, IonBackButton, IonButton,
    IonButtons, IonContent, IonFooter, IonHeader, IonIcon, IonInput, IonItem, IonLabel, IonList, IonListHeader, IonNote,
    IonSegment, IonSegmentButton, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button [defaultHref]="'/room/' + roomId" /></ion-buttons>
        <ion-title>Task</ion-title>
        <ion-buttons slot="end">
          @if (level() === 'full') {
            <ion-button [routerLink]="['/room', roomId, 'task', taskId, 'edit']" aria-label="Edit"><ion-icon slot="icon-only" name="create-outline" /></ion-button>
          }
          @if (canDelete()) {
            <ion-button color="danger" (click)="remove()" aria-label="Delete"><ion-icon slot="icon-only" name="trash-outline" /></ion-button>
          }
        </ion-buttons>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      @if (task(); as t) {
        <div class="ion-padding">
          <h2>{{ t.priority === 'HIGH' ? '❗ ' : '' }}{{ t.title }}</h2>
          @if (t.description) { <p style="white-space: pre-wrap">{{ t.description }}</p> }
          <p class="muted">
            For {{ assigneeName(t) }} · by {{ name(t.createdBy) }}
            {{ t.dueDate ? ' · due ' + t.dueDate : '' }}{{ t.recurrence !== 'NONE' ? ' · repeats ' + t.recurrence.toLowerCase() : '' }}
          </p>
          @if (t.source?.private) { <p class="muted">Created from a private chat</p> }
        </div>

        @if (level() !== 'none') {
          <ion-segment [value]="t.status" (ionChange)="setStatus(t, $any($event.detail.value))" class="ion-padding-horizontal">
            <ion-segment-button value="TODO">To do</ion-segment-button>
            <ion-segment-button value="IN_PROGRESS">In progress</ion-segment-button>
            <ion-segment-button value="DONE">Done</ion-segment-button>
          </ion-segment>
        }
        @if (t.assignee.kind === 'group' && t.status !== 'DONE') {
          <div class="ion-padding-horizontal">
            @if (!t.claimedBy) {
              <ion-button expand="block" fill="outline" (click)="claim(t, true)"><ion-icon slot="start" name="hand-right-outline" />I'll do it</ion-button>
            } @else if (t.claimedBy === me()) {
              <ion-button expand="block" fill="clear" color="medium" (click)="claim(t, false)">I can't do it after all</ion-button>
            } @else {
              <p class="muted">{{ name(t.claimedBy) }} is doing this.</p>
            }
          </div>
        }

        <ion-list>
          <ion-list-header>
            <ion-label>Attachments</ion-label>
            @if (level() !== 'none') { <app-attach-bar [roomId]="roomId" (attached)="attach(t, $event)" /> }
          </ion-list-header>
          @for (a of t.attachments; track a.id) { <ion-item><app-attachment [ref]="a" /></ion-item> }
          @empty { <ion-item lines="none"><ion-note>Photos, files or voice messages, e.g. a photo when it's done.</ion-note></ion-item> }
        </ion-list>

        <ion-list>
          <ion-list-header>Comments</ion-list-header>
          @for (c of comments(); track c.id) {
            <ion-item>
              <ion-label class="ion-text-wrap">
                <h3>{{ name(c.author) }} <ion-note>{{ c.createdAt | date: 'short' }}</ion-note></h3>
                @if (c.text) { <p>{{ c.text }}</p> }
                @for (a of c.attachments; track a.id) { <app-attachment [ref]="a" /> }
              </ion-label>
            </ion-item>
          }
        </ion-list>

        <ion-list>
          <ion-list-header>History</ion-list-header>
          @for (h of history(); track h.id) {
            <ion-item lines="none"><ion-label class="ion-text-wrap"><p>{{ h.at | date: 'short' }} · {{ name(h.by) }}: {{ h.change }}</p></ion-label></ion-item>
          }
        </ion-list>
      } @else {
        <p class="ion-padding muted">This task was deleted or is not available.</p>
      }
    </ion-content>
    @if (task() && level() !== 'none') {
      <ion-footer>
        <ion-toolbar>
          @if (pendingAttachments().length) {
            <ion-note slot="start" class="ion-padding-start">{{ pendingAttachments().length }} attached</ion-note>
          }
          <ion-input [(ngModel)]="text" placeholder="Write a comment" (keyup.enter)="comment()" />
          <ion-buttons slot="end">
            <app-attach-bar [roomId]="roomId" (attached)="pendingAttachments.set([...pendingAttachments(), ...$event])" />
            <ion-button (click)="comment()" aria-label="Send"><ion-icon slot="icon-only" name="send-outline" /></ion-button>
          </ion-buttons>
        </ion-toolbar>
      </ion-footer>
    }
  `,
})
export class TaskDetailPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private tasks = inject(TaskService);
  private ui = inject(UiService);
  readonly roomId = this.route.snapshot.paramMap.get('roomId')!;
  readonly taskId = this.route.snapshot.paramMap.get('taskId')!;
  readonly label = STATUS_LABEL;

  private room = live(() => db.rooms.get(this.roomId), undefined as LocalRoom | undefined);
  readonly task = live(() => db.tasks.get(this.taskId), undefined as Task | undefined);
  readonly comments = live(() => db.comments.where('taskId').equals(this.taskId).sortBy('createdAt'), [] as TaskComment[]);
  readonly history = live(async () => (await db.history.where('taskId').equals(this.taskId).sortBy('at')).reverse(),
    [] as TaskHistoryEntry[]);
  readonly s = computed(() => this.room()?.state);
  readonly me = computed(() => this.room()?.myPubkey ?? '');
  readonly level = computed(() => this.s() && this.task() ? rules.editLevel(this.s()!, this.me(), this.task()!) : 'none');
  readonly canDelete = computed(() => !!this.s() && rules.canDeleteTask(this.s()!, this.me()));
  readonly pendingAttachments = signal<AttachmentRef[]>([]);
  text = '';

  constructor() { addIcons({ createOutline, trashOutline, sendOutline, handRightOutline }); }

  name(pk: string) { return rules.memberName(this.s(), pk); }

  assigneeName(t: Task) {
    if (t.assignee.kind === 'member') return this.name(t.assignee.id);
    return (this.s()?.groups.find(g => g.id === t.assignee.id)?.name ?? 'a group') + ' (anyone)';
  }

  setStatus(t: Task, status: TaskStatus) {
    if (status && status !== t.status) this.ui.run(() => this.tasks.setStatus(t, status));
  }

  claim(t: Task, on: boolean) { this.ui.run(() => this.tasks.claim(t, on)); }

  attach(t: Task, refs: AttachmentRef[]) { this.ui.run(() => this.tasks.addAttachments(t, refs)); }

  async comment() {
    const t = this.task();
    if (!t || (!this.text.trim() && !this.pendingAttachments().length)) return;
    const ok = await this.ui.run(() => this.tasks.comment(t, this.text, this.pendingAttachments()).then(() => true));
    if (ok) { this.text = ''; this.pendingAttachments.set([]); }
  }

  async remove() {
    if (!(await this.ui.confirm('Delete task?', 'It will be removed from everyone\'s devices.', 'Delete', true))) return;
    const ok = await this.ui.run(() => this.tasks.delete(this.roomId, [this.taskId]).then(() => true));
    if (ok) await this.router.navigate(['/room', this.roomId], { replaceUrl: true });
  }
}
