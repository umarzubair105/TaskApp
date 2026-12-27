import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonLabel, IonList, IonListHeader,
  IonNote, IonTextarea, IonTitle, IonToolbar,
} from '@ionic/angular';
import { ConfigService } from '../core/config.service';
import { IdentityService } from '../core/identity.service';
import { NotifyService } from '../core/notify.service';
import { SyncService } from '../core/sync.service';
import { UiService } from '../shared/ui.service';
import { AppUpdateService } from '../core/app-update.service';

@Component({
  selector: 'app-settings',
  imports: [DatePipe, FormsModule, IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem,
    IonLabel, IonList, IonListHeader, IonNote, IonTextarea, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button defaultHref="/rooms" /></ion-buttons>
        <ion-title>Settings</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-list>
        <ion-list-header>Me</ion-list-header>
        <ion-item><ion-label>App version<p>{{ version }}</p></ion-label></ion-item>
        <ion-item button (click)="rename()"><ion-label>My name<p>{{ identity.displayName() }}</p></ion-label></ion-item>
        <ion-item><ion-note>Your name in each room is set by that room's admin.</ion-note></ion-item>
      </ion-list>

      <ion-list>
        <ion-list-header>Backup</ion-list-header>
        @if (words()) {
          <div class="ion-padding">
            <div class="words">@for (w of words()!.split(' '); track $index) { <span>{{ $index + 1 }}. {{ w }}</span> }</div>
            <ion-button expand="block" fill="clear" (click)="words.set(null)">Hide</ion-button>
          </div>
        } @else {
          <ion-button expand="block" fill="outline" class="ion-margin" (click)="showWords()">Show my 12 words</ion-button>
        }
      </ion-list>

      <ion-list>
        <ion-list-header>Sync</ion-list-header>
        <ion-item><ion-label>Status<p>{{ sync.online() ? 'Online' : 'Offline' }} · {{ sync.pending() }} waiting to send
          @if (sync.lastSyncAt()) { · last synced {{ sync.lastSyncAt() | date: 'short' }} }</p></ion-label></ion-item>
        <ion-button expand="block" fill="outline" class="ion-margin" (click)="sync.syncNow()">Sync now</ion-button>
        <ion-button expand="block" fill="outline" class="ion-margin" [disabled]="finding()" (click)="findRooms()">
          {{ finding() ? 'Looking for rooms…' : 'Find my rooms' }}
        </ion-button>
        <ion-item lines="none"><ion-note>Using this app on more than one device (e.g. phone and laptop)? Set up each
          device with the same 12 words. New rooms appear on all of them by themselves; use "Find my rooms" if one is missing.</ion-note></ion-item>
        <ion-item>
          <ion-label>Notifications<p>{{ notifyLabel() }}</p></ion-label>
          @if (notify.permission === 'default') { <ion-button slot="end" (click)="enableNotifications()">Enable</ion-button> }
        </ion-item>
      </ion-list>

      <ion-list>
        <ion-list-header>Servers (advanced)</ion-list-header>
        <ion-item>
          <ion-textarea label="Relays (one per line)" labelPlacement="stacked" rows="4" [(ngModel)]="relays" />
        </ion-item>
        <ion-item>
          <ion-textarea label="File servers (Blossom), one per line, tried in order" labelPlacement="stacked" rows="3" [(ngModel)]="blossom" />
        </ion-item>
        <ion-item lines="none"><ion-note>File servers must accept any file type: attachments are encrypted, so
          servers that only take photos and videos refuse them.</ion-note></ion-item>
        <ion-item><ion-input label="Call server (Jitsi)" labelPlacement="stacked" [(ngModel)]="jitsi" /></ion-item>
        <ion-item><ion-note>Everyone in a room must use at least one relay in common.</ion-note></ion-item>
        <ion-button expand="block" class="ion-margin" (click)="saveServers()">Save servers</ion-button>
      </ion-list>
    </ion-content>
  `,
})
export class SettingsPage {
  readonly identity = inject(IdentityService);
  readonly sync = inject(SyncService);
  readonly notify = inject(NotifyService);
  private config = inject(ConfigService);
  private ui = inject(UiService);
  readonly words = signal<string | null>(null);
  readonly finding = signal(false);
  readonly version = AppUpdateService.version();
  relays = this.config.config().relays.join('\n');
  blossom = this.config.config().blossomServers.join('\n');
  jitsi = this.config.config().jitsiServer;

  notifyLabel() {
    switch (this.notify.permission) {
      case 'granted': return 'On (while the app is running)';
      case 'denied': return 'Blocked in browser settings';
      case 'unsupported': return 'Not supported here (on iPhone: install the app to the Home Screen first)';
      default: return 'Off';
    }
  }

  async enableNotifications() {
    await this.notify.requestPermission();
  }

  async findRooms() {
    this.finding.set(true);
    try {
      const n = await this.sync.restoreRooms();
      await this.ui.toast(n ? `Found ${n} more room${n > 1 ? 's' : ''}.` : 'All your rooms are already here.', 'success');
    } catch (e) {
      await this.ui.error(e);
    } finally {
      this.finding.set(false);
    }
  }

  async rename() {
    const n = await this.ui.prompt('My name', 'Name', this.identity.displayName());
    if (n) await this.identity.setName(n);
  }

  async showWords() {
    if (await this.ui.confirm('Show recovery words?', 'Anyone who sees these words can act as you. Make sure no one is watching.', 'Show')) {
      this.words.set(this.identity.words());
    }
  }

  async saveServers() {
    const relays = this.relays.split(/\s+/).map(r => r.trim()).filter(r => /^wss?:\/\//.test(r));
    if (!relays.length) { await this.ui.toast('Add at least one relay (wss://…)', 'danger'); return; }
    const blossomServers = this.blossom.split(/\s+/).map(s => s.trim().replace(/\/$/, '')).filter(s => /^https?:\/\//.test(s));
    if (!blossomServers.length) { await this.ui.toast('Add at least one file server (https://…)', 'danger'); return; }
    await this.config.update({ relays, blossomServers, jitsiServer: this.jitsi.trim() });
    await this.sync.syncNow();
    await this.ui.toast('Saved', 'success');
  }
}
