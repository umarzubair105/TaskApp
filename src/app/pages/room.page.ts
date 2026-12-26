import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  IonBackButton, IonBadge, IonButton, IonButtons, IonChip, IonContent, IonFab, IonFabButton, IonHeader, IonIcon,
  IonItem, IonLabel, IonList, IonListHeader, IonNote, IonRefresher, IonRefresherContent, IonSegment,
  IonSegmentButton, IonTitle, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  add, chatbubblesOutline, eyeOutline, lockClosedOutline, personAddOutline, peopleOutline, settingsOutline,
} from 'ionicons/icons';
import { ChatService } from '../core/chat.service';
import { db } from '../core/db';
import { LocalRoom, Task } from '../core/models';
import { RoomService } from '../core/room.service';
import * as rules from '../core/rules';
import { SyncService } from '../core/sync.service';
import { STATUS_LABEL } from '../core/task.service';
import { live } from '../shared/live';

type Tab = 'tasks' | 'chats' | 'members';
type Filter = 'mine' | 'open' | 'done';

@Component({
  selector: 'app-room',
  imports: [RouterLink, IonBackButton, IonBadge, IonButton, IonButtons, IonChip, IonContent, IonFab, IonFabButton,
    IonHeader, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonNote, IonRefresher, IonRefresherContent,
    IonSegment, IonSegmentButton, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button defaultHref="/rooms" /></ion-buttons>
        <ion-title>{{ s()?.name }}</ion-title>
        @if (admin()) {
          <ion-buttons slot="end">
            <ion-button [routerLink]="['/room', roomId, 'manage']" aria-label="Manage room"><ion-icon slot="icon-only" name="settings-outline" /></ion-button>
          </ion-buttons>
        }
      </ion-toolbar>
      <ion-toolbar>
        <ion-segment [value]="tab()" (ionChange)="tab.set($any($event.detail.value))">
          <ion-segment-button value="tasks">Tasks</ion-segment-button>
          <ion-segment-button value="chats">Chats</ion-segment-button>
          <ion-segment-button value="members">Members</ion-segment-button>
        </ion-segment>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content /></ion-refresher>
      @if (sync.pending()) {
        <p class="ion-padding-horizontal"><ion-note>{{ sync.pending() }} change(s) waiting to send</ion-note></p>
      }

      @switch (tab()) {
        @case ('tasks') {
          <ion-segment [value]="filter()" (ionChange)="filter.set($any($event.detail.value))" class="ion-padding-horizontal">
            <ion-segment-button value="mine">Mine</ion-segment-button>
            <ion-segment-button value="open">All open</ion-segment-button>
            <ion-segment-button value="done">Done</ion-segment-button>
          </ion-segment>
          <ion-list>
            @for (t of shownTasks(); track t.id) {
              <ion-item [routerLink]="['/room', roomId, 'task', t.id]" detail>
                <ion-label>
                  <h2>{{ t.priority === 'HIGH' ? '❗ ' : '' }}{{ t.title }}</h2>
                  <p>{{ assigneeName(t) }}{{ t.claimedBy ? ' · ' + name(t.claimedBy) + ' is on it' : '' }}
                    {{ t.dueDate ? ' · due ' + t.dueDate : '' }}{{ t.recurrence !== 'NONE' ? ' · repeats' : '' }}</p>
                </ion-label>
                <ion-chip slot="end" [color]="t.status === 'DONE' ? 'success' : t.status === 'IN_PROGRESS' ? 'warning' : 'medium'">
                  {{ label[t.status] }}
                </ion-chip>
              </ion-item>
            } @empty { <p class="ion-padding center muted">No tasks here.</p> }
          </ion-list>
          @if (canCreate()) {
            <ion-fab slot="fixed" vertical="bottom" horizontal="end">
              <ion-fab-button [routerLink]="['/room', roomId, 'task', 'new']" aria-label="New task"><ion-icon name="add" /></ion-fab-button>
            </ion-fab>
          }
        }
        @case ('chats') {
          <ion-list>
            <ion-list-header>Groups</ion-list-header>
            @for (c of groupChats(); track c.id) {
              <ion-item [routerLink]="['/room', roomId, 'chat', c.id]" detail>
                <ion-icon slot="start" name="chatbubbles-outline" />
                <ion-label>{{ c.title }}@if (c.watchedByAdmins) { <p><ion-icon name="eye-outline" /> Parents can see this chat</p> }</ion-label>
              </ion-item>
            }
            <ion-list-header>Private chats</ion-list-header>
            @for (c of dmChats(); track c.id) {
              <ion-item [routerLink]="['/room', roomId, 'chat', c.id]" detail>
                <ion-icon slot="start" name="lock-closed-outline" />
                <ion-label>{{ c.title }}<p>Only the two of you</p></ion-label>
              </ion-item>
            }
          </ion-list>
        }
        @case ('members') {
          <ion-list>
            @for (m of s()?.members ?? []; track m.pubkey) {
              <ion-item [routerLink]="['/room', roomId, 'member', m.pubkey]" detail>
                <ion-icon slot="start" name="people-outline" />
                <ion-label>{{ m.name }}{{ m.pubkey === me() ? ' (you)' : '' }}<p>{{ groupsOf(m.pubkey) }}</p></ion-label>
                @if (m.isAdmin) { <ion-badge slot="end" color="tertiary">admin</ion-badge> }
              </ion-item>
            }
          </ion-list>
          @if (admin()) {
            <ion-button expand="block" class="ion-margin" [routerLink]="['/room', roomId, 'add']">
              <ion-icon slot="start" name="person-add-outline" />Add member
            </ion-button>
          }
        }
      }
    </ion-content>
  `,
})
export class RoomPage implements OnInit {
  readonly sync = inject(SyncService);
  private rooms = inject(RoomService);
  private chat = inject(ChatService);
  readonly roomId = inject(ActivatedRoute).snapshot.paramMap.get('roomId')!;
  readonly label = STATUS_LABEL;
  readonly tab = signal<Tab>('tasks');
  readonly filter = signal<Filter>('mine');

  private room = live(() => db.rooms.get(this.roomId), undefined as LocalRoom | undefined);
  private tasks = live(() => db.tasks.where('roomId').equals(this.roomId).toArray(), [] as Task[]);
  readonly s = computed(() => this.room()?.state);
  readonly me = computed(() => this.room()?.myPubkey ?? '');
  readonly admin = computed(() => !!this.s() && rules.isAdmin(this.s()!, this.me()));
  readonly canCreate = computed(() => !!this.s() && rules.canCreateTask(this.s()!, this.me()));

  readonly shownTasks = computed(() => {
    const s = this.s();
    if (!s) return [];
    const me = this.me();
    const myGroups = new Set(s.groups.filter(g => rules.groupMembers(s, g).includes(me)).map(g => g.id));
    const visible = this.tasks().filter(t => !t.deleted && rules.canSeeTask(s, me, t));
    const prio = { HIGH: 0, NORMAL: 1, LOW: 2 };
    const sorted = (list: Task[]) => list.sort((a, b) =>
      prio[a.priority] - prio[b.priority] || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
    switch (this.filter()) {
      case 'mine':
        return sorted(visible.filter(t => t.status !== 'DONE' && (
          (t.assignee.kind === 'member' && t.assignee.id === me) ||
          (t.assignee.kind === 'group' && myGroups.has(t.assignee.id) && (!t.claimedBy || t.claimedBy === me)) ||
          t.claimedBy === me)));
      case 'open': return sorted(visible.filter(t => t.status !== 'DONE'));
      case 'done': return visible.filter(t => t.status === 'DONE').sort((a, b) => b.updatedAt - a.updatedAt);
    }
  });

  readonly conversations = computed(() => this.s() ? this.chat.conversations(this.s()!, this.me()) : []);
  readonly groupChats = computed(() => this.conversations().filter(c => c.kind === 'group'));
  readonly dmChats = computed(() => this.conversations().filter(c => c.kind === 'dm'));

  constructor() {
    addIcons({ add, settingsOutline, chatbubblesOutline, lockClosedOutline, eyeOutline, personAddOutline, peopleOutline });
  }

  ngOnInit() { this.rooms.markRead(this.roomId); }

  name(pk: string) { return rules.memberName(this.s(), pk); }

  assigneeName(t: Task) {
    if (t.assignee.kind === 'member') return this.name(t.assignee.id);
    return (this.s()?.groups.find(g => g.id === t.assignee.id)?.name ?? 'Group') + ' (anyone)';
  }

  groupsOf(pk: string) {
    const s = this.s();
    if (!s) return '';
    return s.groups.filter(g => !g.everyone && g.members.includes(pk)).map(g => g.name).join(', ');
  }

  async refresh(ev: CustomEvent) {
    await this.sync.syncNow();
    (ev.target as HTMLIonRefresherElement).complete();
  }
}
