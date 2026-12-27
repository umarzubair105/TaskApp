import { Component, computed, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  IonBadge, IonButton, IonCard, IonCardContent, IonCardHeader, IonCardTitle, IonIcon, IonItem, IonLabel, IonList, IonNote,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addCircleOutline, alertCircle, chatbubbleEllipsesOutline, checkmarkDoneCircleOutline, chevronForward,
  lockClosedOutline, peopleOutline, timeOutline,
} from 'ionicons/icons';
import { Hex, RoomState, Task } from '../core/models';
import * as rules from '../core/rules';

/** The room's "Home": my open tasks and my unread chats. */
@Component({
  selector: 'app-room-dashboard',
  imports: [DatePipe, RouterLink, IonBadge, IonButton, IonCard, IonCardContent, IonCardHeader, IonCardTitle, IonIcon,
    IonItem, IonLabel, IonList, IonNote],
  template: `
    <div class="greeting ion-padding-horizontal">
      <h2>Hi {{ myName() }}</h2>
      <p class="muted">
        {{ tasks().length ? tasks().length + ' task' + (tasks().length > 1 ? 's' : '') + ' for you' : 'No open tasks for you' }}
        · {{ unreadTotal() ? unreadTotal() + ' unread message' + (unreadTotal() > 1 ? 's' : '') : 'no unread messages' }}
      </p>
    </div>

    <ion-card>
      <ion-card-header>
        <ion-card-title class="card-title"><ion-icon name="checkmark-done-circle-outline" /> My tasks</ion-card-title>
      </ion-card-header>
      <ion-card-content class="flush">
        <ion-list lines="inset">
          @for (t of tasks().slice(0, 8); track t.id) {
            <ion-item [routerLink]="['/room', roomId(), 'task', t.id]" detail>
              @if (overdue(t)) { <ion-icon slot="start" name="alert-circle" color="danger" /> }
              @else if (t.priority === 'HIGH') { <ion-icon slot="start" name="alert-circle" color="warning" /> }
              @else { <ion-icon slot="start" name="time-outline" color="medium" /> }
              <ion-label>
                <h3>{{ t.title }}</h3>
                <p>{{ due(t) }}{{ t.assignee.kind === 'group' ? ' · ' + groupName(t) : '' }}{{ t.status === 'IN_PROGRESS' ? ' · in progress' : '' }}</p>
              </ion-label>
            </ion-item>
          } @empty {
            <ion-item lines="none"><ion-label class="muted">All done. Nothing waiting for you.</ion-label></ion-item>
          }
        </ion-list>
        <div class="actions">
          @if (tasks().length > 8) { <ion-button fill="clear" size="small" (click)="openTab.emit('tasks')">See all {{ tasks().length }}</ion-button> }
          @if (canCreate()) {
            <ion-button fill="clear" size="small" [routerLink]="['/room', roomId(), 'task', 'new']">
              <ion-icon slot="start" name="add-circle-outline" />New task
            </ion-button>
          }
        </div>
      </ion-card-content>
    </ion-card>

    <ion-card>
      <ion-card-header>
        <ion-card-title class="card-title"><ion-icon name="chatbubble-ellipses-outline" /> Unread chats</ion-card-title>
      </ion-card-header>
      <ion-card-content class="flush">
        <ion-list lines="inset">
          @for (u of unread(); track u.conversationId) {
            <ion-item [routerLink]="['/room', roomId(), 'chat', u.conversationId]" detail>
              <ion-icon slot="start" [name]="u.conversationId.startsWith('dm:') ? 'lock-closed-outline' : 'people-outline'" />
              <ion-label>
                <h3>{{ chatTitle()(u.conversationId) }}</h3>
                <p>{{ authorPrefix(u.conversationId, u.last.author) }}{{ preview(u.last) }}</p>
              </ion-label>
              <div slot="end" class="end">
                <ion-note>{{ u.last.createdAt | date: (isToday(u.last.createdAt) ? 'shortTime' : 'MMM d') }}</ion-note>
                <ion-badge color="primary">{{ u.count }}</ion-badge>
              </div>
            </ion-item>
          } @empty {
            <ion-item lines="none"><ion-label class="muted">You're all caught up.</ion-label></ion-item>
          }
        </ion-list>
        <div class="actions">
          <ion-button fill="clear" size="small" (click)="openTab.emit('chats')">All chats<ion-icon slot="end" name="chevron-forward" /></ion-button>
        </div>
      </ion-card-content>
    </ion-card>
  `,
  styles: [`
    .greeting h2 { margin: 16px 0 2px; font-weight: 600; }
    .greeting p { margin: 0 0 4px; }
    .card-title { font-size: 17px; display: flex; align-items: center; gap: 8px; }
    .flush { padding: 0 0 4px; }
    .actions { display: flex; justify-content: flex-end; padding: 0 8px; }
    .end { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
  `],
})
export class RoomDashboardComponent {
  readonly roomId = input.required<string>();
  readonly state = input.required<RoomState>();
  readonly me = input.required<Hex>();
  readonly tasks = input.required<Task[]>();
  readonly unread = input.required<rules.UnreadChat[]>();
  readonly canCreate = input(false);
  readonly chatTitle = input.required<(conversationId: string) => string>();
  readonly openTab = output<'tasks' | 'chats'>();

  readonly myName = computed(() => rules.memberName(this.state(), this.me()));
  readonly unreadTotal = computed(() => this.unread().reduce((n, u) => n + u.count, 0));
  readonly preview = rules.messagePreview;

  constructor() {
    addIcons({ addCircleOutline, alertCircle, chatbubbleEllipsesOutline, checkmarkDoneCircleOutline, chevronForward,
      lockClosedOutline, peopleOutline, timeOutline });
  }

  overdue(t: Task) { return rules.isOverdue(t); }

  due(t: Task): string {
    if (!t.dueDate) return 'No due date';
    const today = new Date().toLocaleDateString('en-CA');
    const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA');
    if (t.dueDate < today) return 'Overdue · was due ' + t.dueDate;
    if (t.dueDate === today) return 'Due today';
    if (t.dueDate === tomorrow) return 'Due tomorrow';
    return 'Due ' + t.dueDate;
  }

  groupName(t: Task) { return this.state().groups.find(g => g.id === t.assignee.id)?.name ?? 'group'; }

  /** In group chats show who wrote the last message. */
  authorPrefix(conversationId: string, author: Hex) {
    return conversationId.startsWith('group:') ? rules.memberName(this.state(), author) + ': ' : '';
  }

  isToday(ms: number) { return new Date(ms).toDateString() === new Date().toDateString(); }
}
