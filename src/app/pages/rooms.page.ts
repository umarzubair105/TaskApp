import { Component, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  ActionSheetController, IonBadge, IonButton, IonButtons, IonCard, IonCardContent, IonCardHeader,
  IonCardSubtitle, IonCardTitle, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonItem, IonLabel,
  IonList, IonListHeader, IonNote, IonTitle, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { add, cloudOfflineOutline, enterOutline, settingsOutline } from 'ionicons/icons';
import { db } from '../core/db';
import { checkCode } from '../core/identity.service';
import { LocalRoom, RoomTemplate } from '../core/models';
import { RoomService } from '../core/room.service';
import * as rules from '../core/rules';
import { SyncService } from '../core/sync.service';
import { live } from '../shared/live';
import { UiService } from '../shared/ui.service';

@Component({
  selector: 'app-rooms',
  imports: [RouterLink, IonBadge, IonButton, IonButtons, IonCard, IonCardContent, IonCardHeader, IonCardSubtitle,
    IonCardTitle, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonItem, IonLabel, IonList, IonListHeader,
    IonNote, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-title>Rooms</ion-title>
        <ion-buttons slot="end">
          @if (!sync.online()) { <ion-icon name="cloud-offline-outline" color="medium" /> }
          <ion-button routerLink="/settings" aria-label="Settings"><ion-icon slot="icon-only" name="settings-outline" /></ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      @for (r of invitations(); track r.roomId) {
        <ion-card>
          <ion-card-header>
            <ion-card-subtitle>Invitation from {{ inviter(r) }}</ion-card-subtitle>
            <ion-card-title>{{ r.state?.name }}</ion-card-title>
          </ion-card-header>
          <ion-card-content>
            <p>Check code: <strong>{{ codes()[r.roomId] }}</strong>. Make sure {{ inviter(r) }} sees the same code.</p>
            <ion-button (click)="accept(r)">Accept</ion-button>
            <ion-button fill="outline" color="medium" (click)="decline(r)">Decline</ion-button>
          </ion-card-content>
        </ion-card>
      }

      <ion-list>
        @for (r of active(); track r.roomId) {
          <ion-item [routerLink]="['/room', r.roomId]" detail>
            <ion-label>
              <h2>{{ r.state?.name }}</h2>
              <p>{{ r.state?.members?.length }} members{{ isAdmin(r) ? ' · admin' : '' }}</p>
            </ion-label>
            @if (r.unread) { <ion-badge slot="end">{{ r.unread }}</ion-badge> }
          </ion-item>
        } @empty {
          <div class="ion-padding center">
            <p>No rooms yet.</p>
            <p class="muted">Create a room (for example "Family") and add people, or join a room someone else created.</p>
          </div>
        }
      </ion-list>

      <ion-list>
        <ion-list-header>Join</ion-list-header>
        <ion-item routerLink="/join" detail>
          <ion-icon slot="start" name="enter-outline" />
          <ion-label>Join a room<p>Show your code to the room's admin</p></ion-label>
        </ion-item>
      </ion-list>

      @if (sync.pending()) {
        <p class="ion-padding-horizontal"><ion-note>{{ sync.pending() }} change(s) waiting to send</ion-note></p>
      }

      <ion-fab slot="fixed" vertical="bottom" horizontal="end">
        <ion-fab-button (click)="create()" aria-label="Create room"><ion-icon name="add" /></ion-fab-button>
      </ion-fab>
    </ion-content>
  `,
})
export class RoomsPage {
  readonly sync = inject(SyncService);
  private roomsSvc = inject(RoomService);
  private ui = inject(UiService);
  private sheet = inject(ActionSheetController);
  private router = inject(Router);

  private rooms = live(() => db.rooms.toArray(), [] as LocalRoom[]);
  readonly active = () => this.rooms().filter(r => r.status === 'active');
  readonly invitations = () => this.rooms().filter(r => r.status === 'pending');
  readonly codes = signal<Record<string, string>>({});

  constructor() {
    addIcons({ add, settingsOutline, enterOutline, cloudOfflineOutline });
    effect(() => {
      for (const r of this.invitations()) {
        if (r.invitedBy && !this.codes()[r.roomId]) {
          checkCode(r.invitedBy, r.myPubkey).then(c => this.codes.update(m => ({ ...m, [r.roomId]: c })));
        }
      }
    });
  }

  isAdmin(r: LocalRoom) { return !!r.state && rules.isAdmin(r.state, r.myPubkey); }
  inviter(r: LocalRoom) { return rules.memberName(r.state, r.invitedBy ?? ''); }

  async create() {
    const name = await this.ui.prompt('New room', 'Room name, e.g. Family');
    if (!name) return;
    const s = await this.sheet.create({
      header: 'Start from a template',
      buttons: [
        { text: 'Family: Family, Boys, Girls, Parents', data: 'family' },
        { text: 'Workplace: Team', data: 'workplace' },
        { text: 'Friends: Friends', data: 'friends' },
        { text: 'Blank', data: 'blank' },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    await s.present();
    const { data } = await s.onDidDismiss();
    if (!data) return;
    const room = await this.ui.run(() => this.roomsSvc.createRoom(name, data as RoomTemplate));
    if (room) await this.router.navigate(['/room', room.roomId]);
  }

  accept(r: LocalRoom) { return this.ui.run(() => this.roomsSvc.acceptInvitation(r.roomId), 'Joined ' + r.state?.name); }

  async decline(r: LocalRoom) {
    if (await this.ui.confirm('Decline invitation?', `You will not join ${r.state?.name}.`, 'Decline', true)) {
      await this.ui.run(() => this.roomsSvc.declineInvitation(r.roomId));
    }
  }
}
