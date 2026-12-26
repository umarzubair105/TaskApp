import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton, IonButton, IonButtons, IonCheckbox, IonContent, IonHeader, IonIcon, IonInput, IonItem,
  IonLabel, IonList, IonListHeader, IonSelect, IonSelectOption, IonTextarea, IonTitle, IonToggle, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { cameraOutline, imageOutline } from 'ionicons/icons';
import { Html5Qrcode } from 'html5-qrcode';
import { db } from '../core/db';
import { checkCode } from '../core/identity.service';
import { LocalRoom } from '../core/models';
import { JoinCode, RoomService } from '../core/room.service';
import * as rules from '../core/rules';
import { live } from '../shared/live';
import { UiService } from '../shared/ui.service';

/** Admin side of pairing: scan (camera or picture) or paste a member's code. */
@Component({
  selector: 'app-add-member',
  imports: [FormsModule, IonBackButton, IonButton, IonButtons, IonCheckbox, IonContent, IonHeader, IonIcon, IonInput,
    IonItem, IonLabel, IonList, IonListHeader, IonSelect, IonSelectOption, IonTextarea, IonTitle, IonToggle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button defaultHref="/rooms" /></ion-buttons>
        <ion-title>Add member</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">
      @if (!code()) {
        <p>Scan the code shown on the new member's device (<em>Join a room</em> screen).</p>
        <div id="qr-reader" [hidden]="!scanning()"></div>
        @if (scanning()) {
          <ion-button expand="block" color="medium" (click)="stopCamera()">Stop camera</ion-button>
        } @else {
          <ion-button expand="block" (click)="startCamera()"><ion-icon slot="start" name="camera-outline" />Scan with camera</ion-button>
          <input #pic type="file" accept="image/*" hidden (change)="scanPicture($event)" />
          <ion-button expand="block" fill="outline" (click)="pic.click()"><ion-icon slot="start" name="image-outline" />Scan a picture</ion-button>
          <ion-list>
            <ion-item>
              <ion-textarea label="…or paste the link" labelPlacement="stacked" rows="2" [(ngModel)]="pasted" />
            </ion-item>
          </ion-list>
          <ion-button expand="block" fill="clear" [disabled]="!pasted.trim()" (click)="use(pasted)">Use pasted link</ion-button>
        }
      } @else {
        <ion-list>
          <ion-item><ion-input label="Name" labelPlacement="stacked" [(ngModel)]="name" /></ion-item>
          <ion-item lines="none">
            <ion-label>Check code: <strong>{{ check() }}</strong>
              <p>Ask {{ name }} if their screen shows the same code (in person or on a call).</p></ion-label>
          </ion-item>
          @if (!fixedRoom) {
            <ion-item>
              <ion-select label="Room" [value]="roomId()" (ionChange)="pickRoom($event.detail.value)" interface="action-sheet">
                @for (r of adminRooms(); track r.roomId) { <ion-select-option [value]="r.roomId">{{ r.state?.name }}</ion-select-option> }
              </ion-select>
            </ion-item>
          }
        </ion-list>
        @if (room(); as r) {
          <ion-list>
            <ion-list-header>Groups</ion-list-header>
            @for (g of r.state!.groups; track g.id) {
              <ion-item>
                <ion-checkbox [checked]="g.everyone || selected.has(g.id)" [disabled]="g.everyone"
                  (ionChange)="toggle(g.id, $event.detail.checked)">{{ g.name }}{{ g.everyone ? ' (everyone)' : '' }}</ion-checkbox>
              </ion-item>
            }
            <ion-item><ion-toggle [(ngModel)]="makeAdmin">Make admin (e.g. the other parent)</ion-toggle></ion-item>
          </ion-list>
          <ion-button expand="block" (click)="add()">Add {{ name }} to {{ r.state!.name }}</ion-button>
        }
        <ion-button expand="block" fill="clear" (click)="code.set(null)">Scan a different code</ion-button>
      }
    </ion-content>
  `,
})
export class AddMemberPage implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private rooms = inject(RoomService);
  private ui = inject(UiService);

  readonly fixedRoom = this.route.snapshot.paramMap.get('roomId');
  readonly roomId = signal<string | null>(this.fixedRoom);
  private all = live(() => db.rooms.where('status').equals('active').toArray(), [] as LocalRoom[]);
  readonly adminRooms = computed(() => this.all().filter(r => r.state && rules.isAdmin(r.state, r.myPubkey)));
  readonly room = computed(() => this.adminRooms().find(r => r.roomId === this.roomId()));
  readonly code = signal<JoinCode | null>(null);
  readonly check = signal('');
  readonly scanning = signal(false);
  pasted = '';
  name = '';
  makeAdmin = false;
  selected = new Set<string>();
  private scanner?: Html5Qrcode;

  constructor() { addIcons({ cameraOutline, imageOutline }); }

  ngOnInit() {
    // opened from a shared link: #/add?pk=npub...&name=...
    const q = this.route.snapshot.queryParamMap;
    if (q.get('pk')) this.use(`pk=${q.get('pk')}&name=${encodeURIComponent(q.get('name') ?? '')}`);
  }

  async startCamera() {
    this.scanning.set(true);
    await new Promise(r => setTimeout(r));
    this.scanner = new Html5Qrcode('qr-reader');
    try {
      await this.scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: 240 },
        text => { this.stopCamera(); this.use(text); }, () => undefined);
    } catch {
      this.scanning.set(false);
      await this.ui.toast('Camera not available. Use "Scan a picture" instead.', 'danger');
    }
  }

  async stopCamera() {
    this.scanning.set(false);
    try { if (this.scanner?.isScanning) await this.scanner.stop(); } catch { /* already stopped */ }
  }

  async scanPicture(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const text = await new Html5Qrcode('qr-reader').scanFile(f, false);
      await this.use(text);
    } catch {
      await this.ui.toast('No code found in that picture.', 'danger');
    }
  }

  async use(text: string) {
    try {
      const c = this.rooms.parseJoinCode(text);
      this.code.set(c);
      this.name = c.name;
      this.selected.clear();
      if (!this.roomId() && this.adminRooms().length) this.roomId.set(this.adminRooms()[0].roomId);
      const r = this.room() ?? this.adminRooms()[0];
      this.check.set(r ? await checkCode(r.myPubkey, c.pubkey) : '');
    } catch (e) {
      await this.ui.error(e);
    }
  }

  async pickRoom(id: string) {
    this.roomId.set(id);
    this.selected.clear();
    const r = this.room();
    const c = this.code();
    if (r && c) this.check.set(await checkCode(r.myPubkey, c.pubkey));
  }

  toggle(id: string, on: boolean) { on ? this.selected.add(id) : this.selected.delete(id); }

  async add() {
    const r = this.room();
    const c = this.code();
    if (!r || !c) return;
    const ok = await this.ui.run(() => this.rooms.addMember(r.roomId, { ...c, name: this.name.trim() || c.name },
      [...this.selected], this.makeAdmin).then(() => true), `${this.name} was invited`);
    if (ok) await this.router.navigate(['/room', r.roomId], { replaceUrl: true });
  }

  ngOnDestroy() { this.stopCamera(); }
}
