import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ActionSheetController, IonBackButton, IonBadge, IonButton, IonButtons, IonChip, IonContent, IonFab, IonFabButton,
  IonFooter, IonHeader, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonNote, IonRefresher,
  IonRefresherContent, IonSegment, IonSegmentButton, IonTitle, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  add, addCircleOutline, alertCircle, checkboxOutline, chatbubbles, chatbubblesOutline, cloudOfflineOutline,
  ellipsisVertical, eyeOutline, gridOutline, home, homeOutline, lockClosedOutline, people, peopleOutline,
  personAddOutline, personCircleOutline, refreshOutline, settingsOutline, shieldCheckmarkOutline, checkbox, close,
} from 'ionicons/icons';
import { ChatService } from '../core/chat.service';
import { db } from '../core/db';
import { ChatMessage, LocalRoom, Task } from '../core/models';
import { RoomService } from '../core/room.service';
import * as rules from '../core/rules';
import { SyncService } from '../core/sync.service';
import { STATUS_LABEL } from '../core/task.service';
import { live } from '../shared/live';
import { RoomDashboardComponent } from '../shared/room-dashboard.component';

type Tab = 'home' | 'tasks' | 'chats' | 'members';
type Filter = 'mine' | 'open' | 'done';

@Component({
  selector: 'app-room',
  imports: [RouterLink, RoomDashboardComponent, IonBackButton, IonBadge, IonButton, IonButtons, IonChip,
    IonContent, IonFab, IonFabButton, IonFooter, IonHeader, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonNote,
    IonRefresher, IonRefresherContent, IonSegment, IonSegmentButton, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button defaultHref="/rooms" text="" /></ion-buttons>
        <ion-title>{{ s()?.name }}</ion-title>
        <ion-buttons slot="end">
          @if (!sync.online()) { <ion-icon name="cloud-offline-outline" color="medium" class="offline" /> }
          <ion-button (click)="menu()" aria-label="Menu"><ion-icon slot="icon-only" name="ellipsis-vertical" /></ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-header>

    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="refresh($event)"><ion-refresher-content /></ion-refresher>
      @if (sync.pending()) {
        <p class="ion-padding-horizontal"><ion-note>{{ sync.pending() }} change(s) waiting to send</ion-note></p>
      }

      @switch (tab()) {
        @case ('home') {
          @if (s(); as s) {
            <app-room-dashboard [roomId]="roomId" [state]="s" [me]="me()" [tasks]="myTasks()" [unread]="unread()"
              [canCreate]="canCreate()" [chatTitle]="chatTitle" (openTab)="tab.set($event)" />
          }
        }
        @case ('tasks') {
          <ion-segment [value]="filter()" (ionChange)="filter.set($any($event.detail.value))" class="ion-padding-horizontal ion-margin-top">
            <ion-segment-button value="mine">Mine</ion-segment-button>
            <ion-segment-button value="open">All open</ion-segment-button>
            <ion-segment-button value="done">Done</ion-segment-button>
          </ion-segment>
          <ion-list>
            @for (t of shownTasks(); track t.id) {
              <ion-item [routerLink]="['/room', roomId, 'task', t.id]" detail>
                <ion-icon slot="start" [name]="t.status === 'DONE' ? 'checkbox' : overdue(t) || t.priority === 'HIGH' ? 'alert-circle' : 'checkbox-outline'"
                  [color]="t.status === 'DONE' ? 'success' : overdue(t) ? 'danger' : t.priority === 'HIGH' ? 'warning' : 'medium'" />
                <ion-label>
                  <h2>{{ t.title }}</h2>
                  <p>{{ assigneeName(t) }}{{ t.claimedBy ? ' · ' + name(t.claimedBy) + ' is on it' : '' }}
                    {{ t.dueDate ? ' · due ' + t.dueDate : '' }}{{ t.recurrence !== 'NONE' ? ' · repeats' : '' }}</p>
                </ion-label>
                <ion-chip slot="end" [color]="t.status === 'DONE' ? 'success' : t.status === 'IN_PROGRESS' ? 'warning' : 'medium'">
                  {{ label[t.status] }}
                </ion-chip>
              </ion-item>
            } @empty { <p class="ion-padding center muted">No tasks here.</p> }
          </ion-list>
        }
        @case ('chats') {
          <ion-list>
            <ion-list-header>Groups</ion-list-header>
            @for (c of groupChats(); track c.id) {
              <ion-item [routerLink]="['/room', roomId, 'chat', c.id]" detail>
                <ion-icon slot="start" name="people-outline" />
                <ion-label>
                  <h3>{{ c.title }}</h3>
                  <p>@if (c.watchedByAdmins) { <ion-icon name="eye-outline" /> Parents can see this chat · }{{ lastPreview(c.id) }}</p>
                </ion-label>
                @if (unreadCount(c.id); as n) { <ion-badge slot="end">{{ n }}</ion-badge> }
              </ion-item>
            }
            <ion-list-header>Private chats</ion-list-header>
            @for (c of dmChats(); track c.id) {
              <ion-item [routerLink]="['/room', roomId, 'chat', c.id]" detail>
                <ion-icon slot="start" name="lock-closed-outline" />
                <ion-label><h3>{{ c.title }}</h3><p>{{ lastPreview(c.id) || 'Only the two of you' }}</p></ion-label>
                @if (unreadCount(c.id); as n) { <ion-badge slot="end">{{ n }}</ion-badge> }
              </ion-item>
            }
          </ion-list>
        }
        @case ('members') {
          <ion-list>
            @for (m of s()?.members ?? []; track m.pubkey) {
              <ion-item [routerLink]="['/room', roomId, 'member', m.pubkey]" detail>
                <ion-icon slot="start" [name]="m.isAdmin ? 'shield-checkmark-outline' : 'person-circle-outline'" [color]="m.isAdmin ? 'tertiary' : 'medium'" />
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

      @if ((tab() === 'home' || tab() === 'tasks') && canCreate()) {
        <ion-fab slot="fixed" vertical="bottom" horizontal="end">
          <ion-fab-button [routerLink]="['/room', roomId, 'task', 'new']" aria-label="New task"><ion-icon name="add" /></ion-fab-button>
        </ion-fab>
      }
    </ion-content>

    <ion-footer>
      <ion-toolbar>
        <ion-segment [value]="tab()" (ionChange)="tab.set($any($event.detail.value))" class="nav">
          <ion-segment-button value="home" layout="icon-top">
            <ion-icon [name]="tab() === 'home' ? 'home' : 'home-outline'" /><ion-label>Home</ion-label>
          </ion-segment-button>
          <ion-segment-button value="tasks" layout="icon-top">
            <ion-icon [name]="tab() === 'tasks' ? 'checkbox' : 'checkbox-outline'" />
            <ion-label>Tasks{{ myTasks().length ? ' (' + myTasks().length + ')' : '' }}</ion-label>
          </ion-segment-button>
          <ion-segment-button value="chats" layout="icon-top">
            <ion-icon [name]="tab() === 'chats' ? 'chatbubbles' : 'chatbubbles-outline'" />
            <ion-label>Chats{{ unreadTotal() ? ' (' + unreadTotal() + ')' : '' }}</ion-label>
          </ion-segment-button>
          <ion-segment-button value="members" layout="icon-top">
            <ion-icon [name]="tab() === 'members' ? 'people' : 'people-outline'" /><ion-label>Members</ion-label>
          </ion-segment-button>
        </ion-segment>
      </ion-toolbar>
    </ion-footer>
  `,
  styles: [`
    .nav ion-segment-button { min-height: 52px; font-size: 11px; --padding-top: 4px; --padding-bottom: 4px; }
    .nav ion-icon { font-size: 22px; margin-bottom: 2px; }
    .offline { margin-right: 6px; font-size: 20px; }
  `],
})
export class RoomPage implements OnInit {
  readonly sync = inject(SyncService);
  private rooms = inject(RoomService);
  private chat = inject(ChatService);
  private sheet = inject(ActionSheetController);
  private router = inject(Router);
  readonly roomId = inject(ActivatedRoute).snapshot.paramMap.get('roomId')!;
  readonly label = STATUS_LABEL;
  readonly tab = signal<Tab>('home');
  readonly filter = signal<Filter>('mine');

  private room = live(() => db.rooms.get(this.roomId), undefined as LocalRoom | undefined);
  private tasks = live(() => db.tasks.where('roomId').equals(this.roomId).toArray(), [] as Task[]);
  private messages = live(() => db.messages.where('roomId').equals(this.roomId).toArray(), [] as ChatMessage[]);
  readonly s = computed(() => this.room()?.state);
  readonly me = computed(() => this.room()?.myPubkey ?? '');
  readonly admin = computed(() => !!this.s() && rules.isAdmin(this.s()!, this.me()));
  readonly canCreate = computed(() => !!this.s() && rules.canCreateTask(this.s()!, this.me()));

  readonly myTasks = computed(() => this.s() ? rules.myOpenTasks(this.s()!, this.me(), this.tasks()) : []);
  readonly unread = computed(() => this.s() ? rules.unreadChats(this.s()!, this.me(), this.messages(), this.room()?.readAt) : []);
  readonly unreadTotal = computed(() => this.unread().reduce((n, u) => n + u.count, 0));

  readonly shownTasks = computed(() => {
    const s = this.s();
    if (!s) return [];
    const visible = this.tasks().filter(t => !t.deleted && rules.canSeeTask(s, this.me(), t));
    switch (this.filter()) {
      case 'mine': return this.myTasks();
      case 'open': return rules.sortOpenTasks(visible.filter(t => t.status !== 'DONE'));
      case 'done': return visible.filter(t => t.status === 'DONE').sort((a, b) => b.updatedAt - a.updatedAt);
    }
  });

  readonly conversations = computed(() => this.s() ? this.chat.conversations(this.s()!, this.me()) : []);
  readonly groupChats = computed(() => this.conversations().filter(c => c.kind === 'group'));
  readonly dmChats = computed(() => this.conversations().filter(c => c.kind === 'dm'));
  private lastByConversation = computed(() => {
    const map = new Map<string, ChatMessage>();
    for (const m of this.messages()) {
      const cur = map.get(m.conversationId);
      if (!cur || m.createdAt > cur.createdAt) map.set(m.conversationId, m);
    }
    return map;
  });

  /** Title of a chat, for the dashboard. */
  readonly chatTitle = (conversationId: string) =>
    this.s() ? this.chat.title(this.s()!, this.me(), conversationId) : 'Chat';

  constructor() {
    addIcons({
      add, addCircleOutline, alertCircle, checkbox, close, checkboxOutline, chatbubbles, chatbubblesOutline, cloudOfflineOutline,
      ellipsisVertical, eyeOutline, gridOutline, home, homeOutline, lockClosedOutline, people, peopleOutline,
      personAddOutline, personCircleOutline, refreshOutline, settingsOutline, shieldCheckmarkOutline,
    });
  }

  ngOnInit() { this.rooms.markRead(this.roomId); }

  name(pk: string) { return rules.memberName(this.s(), pk); }
  overdue(t: Task) { return rules.isOverdue(t); }
  unreadCount(conversationId: string) { return this.unread().find(u => u.conversationId === conversationId)?.count ?? 0; }

  lastPreview(conversationId: string) {
    const m = this.lastByConversation().get(conversationId);
    if (!m) return '';
    const who = m.author === this.me() ? 'You' : this.name(m.author);
    return `${who}: ${rules.messagePreview(m)}`;
  }

  assigneeName(t: Task) {
    if (t.assignee.kind === 'member') return this.name(t.assignee.id);
    return (this.s()?.groups.find(g => g.id === t.assignee.id)?.name ?? 'Group') + ' (anyone)';
  }

  groupsOf(pk: string) {
    const s = this.s();
    if (!s) return '';
    return s.groups.filter(g => !g.everyone && g.members.includes(pk)).map(g => g.name).join(', ');
  }

  /** The ⋮ menu: actions for this room. */
  async menu() {
    const buttons: { text: string; icon: string; data?: string; role?: string }[] = [];
    if (this.canCreate()) buttons.push({ text: 'New task', icon: 'add-circle-outline', data: 'task' });
    if (this.admin()) {
      buttons.push({ text: 'Add member', icon: 'person-add-outline', data: 'add' });
      buttons.push({ text: 'Manage room', icon: 'settings-outline', data: 'manage' });
    }
    buttons.push(
      { text: 'All rooms', icon: 'grid-outline', data: 'rooms' },
      { text: 'Sync now', icon: 'refresh-outline', data: 'sync' },
      { text: 'Settings', icon: 'person-circle-outline', data: 'settings' },
      { text: 'Cancel', icon: 'close', role: 'cancel' },
    );
    const a = await this.sheet.create({ header: this.s()?.name, buttons });
    await a.present();
    const { data } = await a.onDidDismiss();
    switch (data) {
      case 'task': return this.router.navigate(['/room', this.roomId, 'task', 'new']);
      case 'add': return this.router.navigate(['/room', this.roomId, 'add']);
      case 'manage': return this.router.navigate(['/room', this.roomId, 'manage']);
      case 'rooms': return this.router.navigateByUrl('/rooms');
      case 'settings': return this.router.navigateByUrl('/settings');
      case 'sync': return this.sync.syncNow();
    }
    return undefined;
  }

  async refresh(ev: CustomEvent) {
    await this.sync.syncNow();
    (ev.target as HTMLIonRefresherElement).complete();
  }
}
