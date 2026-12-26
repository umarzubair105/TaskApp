import { Component, OnDestroy, effect, inject, input, signal } from '@angular/core';
import { IonButton, IonIcon, IonSpinner } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { documentOutline, downloadOutline, micOutline } from 'ionicons/icons';
import { AttachmentService } from '../core/attachment.service';
import { AttachmentRef } from '../core/models';

/** Shows one attachment: a photo, a playable voice message or a downloadable file. */
@Component({
  selector: 'app-attachment',
  imports: [IonButton, IonIcon, IonSpinner],
  template: `
    @switch (ref().kind) {
      @case ('image') {
        @if (url()) { <img [src]="url()" [alt]="ref().name" (click)="download()" class="photo" /> }
        @else if (error()) { <span class="err">{{ error() }}</span> }
        @else { <ion-spinner name="dots" /> }
      }
      @case ('voice') {
        <div class="voice">
          <ion-icon name="mic-outline" />
          @if (url()) { <audio [src]="url()" controls preload="metadata"></audio> }
          @else if (error()) { <span class="err">{{ error() }}</span> }
          @else { <ion-spinner name="dots" /> }
          <span class="len">{{ ref().durationSec ?? 0 }}s</span>
        </div>
      }
      @default {
        <ion-button fill="outline" size="small" (click)="download()">
          <ion-icon slot="start" name="document-outline" />
          {{ ref().name }} ({{ sizeLabel() }})
          <ion-icon slot="end" name="download-outline" />
        </ion-button>
      }
    }
  `,
  styles: [`
    .photo { max-width: 220px; max-height: 220px; border-radius: 8px; display: block; cursor: pointer; }
    .voice { display: flex; align-items: center; gap: 6px; }
    audio { height: 36px; max-width: 220px; }
    .len { font-size: 12px; opacity: .7; }
    .err { font-size: 12px; color: var(--ion-color-danger); }
  `],
})
export class AttachmentViewComponent implements OnDestroy {
  readonly ref = input.required<AttachmentRef>();
  readonly url = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  private svc = inject(AttachmentService);

  constructor() {
    addIcons({ documentOutline, downloadOutline, micOutline });
    effect(() => {
      const r = this.ref();
      if (r.kind === 'image' || r.kind === 'voice') this.load(r);
    });
  }

  sizeLabel(): string {
    const s = this.ref().size;
    return s > 1_048_576 ? (s / 1_048_576).toFixed(1) + ' MB' : Math.ceil(s / 1024) + ' KB';
  }

  private async load(r: AttachmentRef) {
    try {
      const blob = await this.svc.open(r);
      this.revoke();
      this.url.set(URL.createObjectURL(blob));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Could not open file');
    }
  }

  async download() {
    try {
      const blob = await this.svc.open(this.ref());
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = this.ref().name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Could not open file');
    }
  }

  private revoke() {
    const u = this.url();
    if (u) URL.revokeObjectURL(u);
  }

  ngOnDestroy() { this.revoke(); }
}
