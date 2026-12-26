import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonButton, IonContent, IonHeader, IonInput, IonItem, IonList, IonSpinner, IonText, IonTextarea,
  IonTitle, IonToolbar,
} from '@ionic/angular';
import { AppStartService } from '../app-start.service';
import { IdentityService } from '../core/identity.service';
import { SyncService } from '../core/sync.service';
import { UiService } from '../shared/ui.service';

type Step = 'name' | 'choose' | 'words' | 'confirm' | 'restore' | 'working';

/**
 * First start: pick a name, then either create a new 12-word recovery phrase
 * (and prove it was written down) or restore from an existing phrase.
 */
@Component({
  selector: 'app-setup',
  imports: [FormsModule, IonButton, IonContent, IonHeader, IonInput, IonItem, IonList, IonSpinner, IonText,
    IonTextarea, IonTitle, IonToolbar],
  template: `
    <ion-header><ion-toolbar><ion-title>Welcome</ion-title></ion-toolbar></ion-header>
    <ion-content class="ion-padding">
      @switch (step()) {
        @case ('name') {
          <h2>What should your family call you?</h2>
          <ion-list>
            <ion-item><ion-input label="Your name" labelPlacement="stacked" [(ngModel)]="name" placeholder="e.g. Dad" /></ion-item>
          </ion-list>
          <ion-button expand="block" [disabled]="!name.trim()" (click)="step.set('choose')">Continue</ion-button>
        }
        @case ('choose') {
          <h2>Set up this device</h2>
          <p class="muted">No phone number or email needed. Your identity is a secret key kept on this device,
            backed up by 12 words.</p>
          <ion-button expand="block" (click)="createWords()">I'm new: create my key</ion-button>
          <ion-button expand="block" fill="outline" (click)="step.set('restore')">Restore with my 12 words</ion-button>
        }
        @case ('words') {
          <h2>Write down these 12 words</h2>
          <p class="muted">They are the only way to get your rooms back if you lose or change this device.
            Keep them on paper, somewhere safe. Never share them.</p>
          <div class="words">
            @for (w of wordList(); track $index) { <span>{{ $index + 1 }}. {{ w }}</span> }
          </div>
          <ion-button expand="block" class="ion-margin-top" (click)="startConfirm()">I wrote them down</ion-button>
        }
        @case ('confirm') {
          <h2>Check your backup</h2>
          <p class="muted">Type the words with these numbers.</p>
          <ion-list>
            @for (i of askIdx(); track i) {
              <ion-item><ion-input [label]="'Word ' + (i + 1)" labelPlacement="stacked" [(ngModel)]="answers[i]"
                autocapitalize="off" autocorrect="off" /></ion-item>
            }
          </ion-list>
          <ion-button expand="block" (click)="checkAndSave()">Finish</ion-button>
          <ion-button expand="block" fill="clear" (click)="step.set('words')">Show the words again</ion-button>
        }
        @case ('restore') {
          <h2>Restore</h2>
          <ion-list>
            <ion-item>
              <ion-textarea label="Your 12 words" labelPlacement="stacked" [(ngModel)]="restoreWords" rows="4"
                autocapitalize="off" autocorrect="off" placeholder="word1 word2 word3 ..." />
            </ion-item>
          </ion-list>
          <ion-button expand="block" (click)="restore()">Restore</ion-button>
          <ion-button expand="block" fill="clear" (click)="step.set('choose')">Back</ion-button>
        }
        @case ('working') {
          <div class="center ion-padding"><ion-spinner /><p><ion-text>{{ working() }}</ion-text></p></div>
        }
      }
    </ion-content>
  `,
})
export class SetupPage {
  private identity = inject(IdentityService);
  private sync = inject(SyncService);
  private start = inject(AppStartService);
  private router = inject(Router);
  private ui = inject(UiService);

  readonly step = signal<Step>('name');
  readonly wordList = signal<string[]>([]);
  readonly askIdx = signal<number[]>([]);
  readonly working = signal('');
  name = '';
  restoreWords = '';
  answers: Record<number, string> = {};
  private words = '';

  createWords() {
    this.words = this.identity.newWords();
    this.wordList.set(this.words.split(' '));
    this.step.set('words');
  }

  startConfirm() {
    const idx = new Set<number>();
    while (idx.size < 3) idx.add(Math.floor(Math.random() * 12));
    this.askIdx.set([...idx].sort((a, b) => a - b));
    this.answers = {};
    this.step.set('confirm');
  }

  async checkAndSave() {
    const list = this.wordList();
    const ok = this.askIdx().every(i => (this.answers[i] ?? '').trim().toLowerCase() === list[i]);
    if (!ok) { await this.ui.toast('Those words do not match. Please check your paper.', 'danger'); return; }
    this.step.set('working');
    this.working.set('Setting up…');
    await this.ui.run(async () => {
      await this.identity.save(this.words, this.name);
      await this.start.startSync();
      await this.router.navigateByUrl('/rooms', { replaceUrl: true });
    });
  }

  async restore() {
    if (!this.identity.isValidWords(this.restoreWords)) {
      await this.ui.toast('That is not a valid 12-word phrase. Check spelling and order.', 'danger');
      return;
    }
    this.step.set('working');
    this.working.set('Looking for your rooms…');
    const r = await this.ui.run(async () => {
      await this.identity.save(this.restoreWords, this.name);
      const n = await this.sync.restoreRooms();
      await this.start.startSync();
      return n;
    });
    if (r === undefined) { this.step.set('restore'); return; }
    await this.ui.toast(r ? `Restored ${r} room${r > 1 ? 's' : ''}.` : 'No rooms found yet. Ask an admin to add you again if needed.');
    await this.router.navigateByUrl('/rooms', { replaceUrl: true });
  }
}
