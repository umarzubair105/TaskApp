import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonItem, IonLabel, IonList,
  IonSpinner, IonTitle, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { copyOutline, refreshOutline, shareSocialOutline } from 'ionicons/icons';
import QRCode from 'qrcode';
import { db } from '../core/db';
import { LocalRoom } from '../core/models';
import { JoinCode, RoomService } from '../core/room.service';
import { live } from '../shared/live';
import { UiService } from '../shared/ui.service';

/** Member side of pairing: show "My code" for an admin to scan, or share it. */
@Component({
  selector: 'app-join',
  imports: [RouterLink, IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonItem, IonLabel,
    IonList, IonSpinner, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button defaultHref="/rooms" /></ion-buttons>
        <ion-title>Join a room</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">
      <p>Ask the room's admin to open the room, tap <strong>Add member</strong> and scan this code.</p>
      @if (qr()) { <img class="qr" [src]="qr()" alt="My join code" /> } @else { <div class="center"><ion-spinner /></div> }
      <p class="center"><strong>{{ code()?.name }}</strong></p>

      <p class="muted">Not in the same place? Send your code. The admin can scan the picture or open the link.</p>
      <ion-button expand="block" (click)="share()"><ion-icon slot="start" name="share-social-outline" />Share my code</ion-button>
      <ion-button expand="block" fill="outline" (click)="copy()"><ion-icon slot="start" name="copy-outline" />Copy link</ion-button>

      @if (invites().length) {
        <ion-list>
          @for (r of invites(); track r.roomId) {
            <ion-item routerLink="/rooms" detail>
              <ion-label>Invitation to {{ r.state?.name }}<p>Open Rooms to accept</p></ion-label>
            </ion-item>
          }
        </ion-list>
      } @else {
        <p class="muted center">Waiting for an admin to add you… This screen can stay open or be closed.</p>
      }

      <ion-button expand="block" fill="clear" size="small" (click)="regenerate()">
        <ion-icon slot="start" name="refresh-outline" />Make a new code (for another room)
      </ion-button>
    </ion-content>
  `,
})
export class JoinPage implements OnInit {
  private rooms = inject(RoomService);
  private ui = inject(UiService);
  readonly code = signal<JoinCode | null>(null);
  readonly qr = signal<string | null>(null);
  readonly invites = live(() => db.rooms.where('status').equals('pending').toArray(), [] as LocalRoom[]);

  constructor() { addIcons({ shareSocialOutline, copyOutline, refreshOutline }); }

  async ngOnInit() { await this.show(await this.rooms.myJoinCode()); }

  private async show(c: JoinCode) {
    this.code.set(c);
    this.qr.set(await QRCode.toDataURL(this.rooms.encodeJoinCode(c), { width: 600, margin: 1 }));
  }

  async regenerate() { await this.show(await this.rooms.newJoinCode()); }

  async share() {
    const c = this.code();
    if (!c) return;
    const link = this.rooms.joinLink(c);
    const text = `Add me (${c.name}) to your room: ${link}`;
    try {
      const png = await (await fetch(this.qr()!)).blob();
      const file = new File([png], 'my-join-code.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text });
      else if (navigator.share) await navigator.share({ text });
      else await this.copy();
    } catch { /* user closed the share sheet */ }
  }

  async copy() {
    const c = this.code();
    if (!c) return;
    await navigator.clipboard.writeText(this.rooms.joinLink(c));
    await this.ui.toast('Link copied');
  }
}
