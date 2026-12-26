import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonBackButton, IonButton, IonButtons, IonCheckbox, IonContent, IonHeader, IonIcon, IonItem, IonLabel, IonList,
  IonListHeader, IonTitle, IonToggle, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { chatbubbleOutline } from 'ionicons/icons';
import { db } from '../core/db';
import { LocalRoom } from '../core/models';
import { RoomService } from '../core/room.service';
import * as rules from '../core/rules';
import { live } from '../shared/live';
import { UiService } from '../shared/ui.service';

@Component({
  selector: 'app-member',
  imports: [RouterLink, IonBackButton, IonButton, IonButtons, IonCheckbox, IonContent, IonHeader, IonIcon, IonItem,
    IonLabel, IonList, IonListHeader, IonTitle, IonToggle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button [defaultHref]="'/room/' + roomId" /></ion-buttons>
        <ion-title>{{ m()?.name }}</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      @if (m(); as m) {
        @if (m.pubkey !== me()) {
          <ion-button expand="block" class="ion-margin" [routerLink]="['/room', roomId, 'chat', dm()]">
            <ion-icon slot="start" name="chatbubble-outline" />Private chat
          </ion-button>
        }
        @if (admin()) {
          <ion-list>
            <ion-item button (click)="rename()"><ion-label>Name<p>{{ m.name }}</p></ion-label></ion-item>
            <ion-item><ion-toggle [checked]="m.isAdmin" (ionChange)="setAdmin($event.detail.checked)">Admin</ion-toggle></ion-item>
          </ion-list>
          <ion-list>
            <ion-list-header>Groups</ion-list-header>
            @for (g of s()!.groups; track g.id) {
              <ion-item>
                <ion-checkbox [checked]="g.everyone || g.members.includes(m.pubkey)" [disabled]="g.everyone"
                  (ionChange)="setGroup(g.id, $event.detail.checked)">{{ g.name }}</ion-checkbox>
              </ion-item>
            }
          </ion-list>
          @if (m.pubkey !== me()) {
            <ion-button expand="block" color="danger" fill="outline" class="ion-margin" (click)="remove()">Remove from room</ion-button>
          }
        }
        @if (m.pubkey === me() && !admin()) {
          <ion-button expand="block" color="danger" fill="outline" class="ion-margin" (click)="leave()">Leave room</ion-button>
        }
      }
    </ion-content>
  `,
})
export class MemberPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private rooms = inject(RoomService);
  private ui = inject(UiService);
  readonly roomId = this.route.snapshot.paramMap.get('roomId')!;
  private pubkey = this.route.snapshot.paramMap.get('pubkey')!;
  private room = live(() => db.rooms.get(this.roomId), undefined as LocalRoom | undefined);
  readonly s = computed(() => this.room()?.state);
  readonly me = computed(() => this.room()?.myPubkey ?? '');
  readonly m = computed(() => this.s() ? rules.member(this.s()!, this.pubkey) : undefined);
  readonly admin = computed(() => !!this.s() && rules.isAdmin(this.s()!, this.me()));
  readonly dm = computed(() => rules.dmConversation(this.me(), this.pubkey));

  constructor() { addIcons({ chatbubbleOutline }); }

  async rename() {
    const n = await this.ui.prompt('Name', 'Name', this.m()?.name);
    if (n) await this.ui.run(() => this.rooms.renameMember(this.roomId, this.pubkey, n));
  }

  setAdmin(on: boolean) { this.ui.run(() => this.rooms.setAdmin(this.roomId, this.pubkey, on)); }

  setGroup(groupId: string, on: boolean) {
    const s = this.s()!;
    const current = s.groups.filter(g => !g.everyone && g.members.includes(this.pubkey)).map(g => g.id);
    const next = on ? [...new Set([...current, groupId])] : current.filter(id => id !== groupId);
    this.ui.run(() => this.rooms.setMemberGroups(this.roomId, this.pubkey, next));
  }

  async remove() {
    if (!(await this.ui.confirm(`Remove ${this.m()?.name}?`, 'They will no longer receive anything from this room.', 'Remove', true))) return;
    const ok = await this.ui.run(() => this.rooms.removeMember(this.roomId, this.pubkey).then(() => true));
    if (ok) await this.router.navigate(['/room', this.roomId], { replaceUrl: true });
  }

  async leave() {
    if (!(await this.ui.confirm('Leave room?', 'You will need a new invitation to come back.', 'Leave', true))) return;
    const ok = await this.ui.run(() => this.rooms.leave(this.roomId).then(() => true));
    if (ok) await this.router.navigateByUrl('/rooms', { replaceUrl: true });
  }
}
