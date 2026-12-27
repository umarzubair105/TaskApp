import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  ActionSheetController, IonBackButton, IonButton, IonButtons, IonContent, IonFooter, IonHeader, IonIcon, IonInput,
  IonNote, IonTitle, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { callOutline, checkboxOutline, sendOutline, videocamOutline } from 'ionicons/icons';
import { ChatService } from '../core/chat.service';
import { db } from '../core/db';
import { AttachmentRef, ChatMessage, LocalRoom } from '../core/models';
import * as rules from '../core/rules';
import { AttachBarComponent } from '../shared/attach-bar.component';
import { AttachmentViewComponent } from '../shared/attachment-view.component';
import { live } from '../shared/live';
import { UiService } from '../shared/ui.service';

@Component({
  selector: 'app-chat',
  imports: [DatePipe, FormsModule, AttachBarComponent, AttachmentViewComponent, IonBackButton, IonButton, IonButtons,
    IonContent, IonFooter, IonHeader, IonIcon, IonInput, IonNote, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button [defaultHref]="'/room/' + roomId" /></ion-buttons>
        <ion-title>{{ title() }}</ion-title>
        <ion-buttons slot="end">
          <ion-button (click)="call(false)" aria-label="Voice call"><ion-icon slot="icon-only" name="call-outline" /></ion-button>
          <ion-button (click)="call(true)" aria-label="Video call"><ion-icon slot="icon-only" name="videocam-outline" /></ion-button>
        </ion-buttons>
      </ion-toolbar>
      @if (watched()) { <div class="notice">👀 Parents can see this chat</div> }
      @if (isDm()) { <div class="notice">🔒 Private: only the two of you can read this chat</div> }
    </ion-header>
    <ion-content #content class="ion-padding">
      @for (m of messages(); track m.id) {
        <div class="msg" [class.mine]="m.author === me()" (click)="menu(m)">
          @if (m.author !== me()) { <div class="who">{{ name(m.author) }}</div> }
          @if (m.text) { <div class="text">{{ m.text }}</div> }
          @if (m.callLink) { <ion-button size="small" [href]="m.callLink" target="_blank">Join call</ion-button> }
          @for (a of m.attachments; track a.id) { <app-attachment [ref]="a" /> }
          <div class="time">{{ m.createdAt | date: 'short' }}</div>
        </div>
      } @empty { <p class="center muted">No messages yet. Say hello!</p> }
    </ion-content>
    <ion-footer>
      <ion-toolbar>
        @if (pending().length) { <ion-note slot="start" class="ion-padding-start">{{ pending().length }} attached</ion-note> }
        <ion-input [(ngModel)]="text" placeholder="Message" (keyup.enter)="send()" />
        <ion-buttons slot="end">
          <app-attach-bar [roomId]="roomId" (attached)="onAttached($event)" />
          <ion-button (click)="send()" aria-label="Send"><ion-icon slot="icon-only" name="send-outline" /></ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-footer>
  `,
  styles: [`
    .msg { max-width: 80%; margin: 6px 0; padding: 8px 10px; border-radius: 12px; background: var(--ion-color-light); }
    .msg.mine { margin-left: auto; background: var(--ion-color-primary); color: var(--ion-color-primary-contrast); }
    .who { font-size: 12px; font-weight: 600; opacity: .8; }
    .text { white-space: pre-wrap; word-break: break-word; }
    .time { font-size: 10px; opacity: .6; text-align: right; }
  `],
})
export class ChatPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private chat = inject(ChatService);
  private ui = inject(UiService);
  private sheet = inject(ActionSheetController);
  private content = viewChild<ElementRef<HTMLIonContentElement>>('content');
  readonly roomId = this.route.snapshot.paramMap.get('roomId')!;
  readonly conversationId = this.route.snapshot.paramMap.get('conversationId')!;

  private room = live(() => db.rooms.get(this.roomId), undefined as LocalRoom | undefined);
  readonly messages = live(() => db.messages.where('[conversationId+createdAt]')
    .between([this.conversationId, 0], [this.conversationId, Infinity]).toArray(), [] as ChatMessage[]);
  readonly s = computed(() => this.room()?.state);
  readonly me = computed(() => this.room()?.myPubkey ?? '');
  readonly title = computed(() => this.s() ? this.chat.title(this.s()!, this.me(), this.conversationId) : 'Chat');
  readonly isDm = computed(() => this.conversationId.startsWith('dm:'));
  readonly watched = computed(() => !!this.s() && !rules.isAdmin(this.s()!, this.me())
    && rules.adminsWatching(this.s()!, this.conversationId));
  readonly pending = signal<AttachmentRef[]>([]);
  text = '';

  /** True while this chat is the screen in front (Ionic keeps pages alive in its back stack). */
  private onScreen = signal(false);

  constructor() {
    addIcons({ sendOutline, callOutline, videocamOutline, checkboxOutline });
    effect(() => {
      this.messages();
      setTimeout(() => (this.content()?.nativeElement as any)?.scrollToBottom?.(200), 50);
    });
    // Everything shown while the chat is on screen counts as read.
    effect(() => {
      const list = this.messages();
      if (!this.onScreen() || !list.length) return;
      this.chat.markRead(this.roomId, this.conversationId, Math.max(...list.map(m => m.createdAt)));
    });
  }

  ionViewDidEnter() { this.onScreen.set(true); }
  ionViewWillLeave() { this.onScreen.set(false); }

  name(pk: string) { return rules.memberName(this.s(), pk); }

  onAttached(refs: AttachmentRef[]) {
    this.pending.set([...this.pending(), ...refs]);
    // voice messages are sent straight away, like in other messengers
    if (refs.every(r => r.kind === 'voice')) this.send();
  }

  async send() {
    if (!this.text.trim() && !this.pending().length) return;
    const ok = await this.ui.run(() => this.chat.send(this.roomId, this.conversationId, this.text, this.pending()));
    if (ok) { this.text = ''; this.pending.set([]); }
  }

  async call(video: boolean) {
    const link = await this.ui.run(() => this.chat.startCall(this.roomId, this.conversationId, video));
    if (link) window.open(link, '_blank');
  }

  async menu(m: ChatMessage) {
    const s = this.s();
    if (!s || !rules.canCreateTask(s, this.me())) return;
    const a = await this.sheet.create({
      buttons: [{ text: 'Make a task from this message', icon: 'checkbox-outline', data: 'task' }, { text: 'Cancel', role: 'cancel' }],
    });
    await a.present();
    const { data } = await a.onDidDismiss();
    if (data === 'task') await this.router.navigate(['/room', this.roomId, 'task', 'new'], { queryParams: { fromMessage: m.id } });
  }
}
