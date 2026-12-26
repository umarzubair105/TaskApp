import { Component, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { IonButton, IonIcon, IonSpinner } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { attachOutline, closeOutline, micOutline, stopCircleOutline } from 'ionicons/icons';
import { AttachmentService, MAX_VOICE_SECONDS, VoiceRecorder } from '../core/attachment.service';
import { AttachmentRef } from '../core/models';
import { UiService } from './ui.service';

/**
 * Buttons to attach a photo/file or record a voice message.
 * Emits the uploaded (encrypted) attachment references.
 */
@Component({
  selector: 'app-attach-bar',
  imports: [IonButton, IonIcon, IonSpinner],
  template: `
    <input #file type="file" hidden multiple (change)="picked($event)" />
    @if (busy()) {
      <ion-spinner name="crescent" />
    } @else if (recording()) {
      <ion-button color="danger" fill="clear" (click)="stopRecording()">
        <ion-icon slot="start" name="stop-circle-outline" /> {{ seconds() }}s / {{ max }}s
      </ion-button>
      <ion-button fill="clear" (click)="cancelRecording()"><ion-icon name="close-outline" /></ion-button>
    } @else {
      <ion-button fill="clear" (click)="file.click()" aria-label="Attach file"><ion-icon name="attach-outline" /></ion-button>
      @if (canRecord) {
        <ion-button fill="clear" (click)="startRecording()" aria-label="Record voice message"><ion-icon name="mic-outline" /></ion-button>
      }
    }
  `,
  styles: [`:host { display: inline-flex; align-items: center; }`],
})
export class AttachBarComponent {
  readonly roomId = input.required<string>();
  readonly attached = output<AttachmentRef[]>();
  readonly busy = signal(false);
  readonly recording = signal(false);
  readonly seconds = signal(0);
  readonly canRecord = VoiceRecorder.supported();
  readonly max = MAX_VOICE_SECONDS;

  private svc = inject(AttachmentService);
  private ui = inject(UiService);
  private fileInput = viewChild<ElementRef<HTMLInputElement>>('file');
  private recorder = new VoiceRecorder();
  private tick?: ReturnType<typeof setInterval>;

  constructor() {
    addIcons({ attachOutline, micOutline, stopCircleOutline, closeOutline });
  }

  async picked(ev: Event) {
    const files = [...((ev.target as HTMLInputElement).files ?? [])];
    if (!files.length) return;
    this.busy.set(true);
    try {
      const refs: AttachmentRef[] = [];
      for (const f of files) refs.push(await this.svc.fromFile(this.roomId(), f));
      this.attached.emit(refs);
    } catch (e) {
      await this.ui.error(e);
    } finally {
      this.busy.set(false);
      const el = this.fileInput()?.nativeElement;
      if (el) el.value = '';
    }
  }

  async startRecording() {
    try {
      await this.recorder.start();
      this.recording.set(true);
      this.seconds.set(0);
      this.tick = setInterval(() => {
        this.seconds.update(s => s + 1);
        if (this.seconds() >= this.max) this.stopRecording();
      }, 1000);
    } catch {
      await this.ui.toast('Microphone not available. Allow microphone access for this app.', 'danger');
    }
  }

  async stopRecording() {
    if (!this.recording()) return;
    clearInterval(this.tick);
    this.recording.set(false);
    const rec = await this.recorder.stop();
    if (rec.durationSec < 1) return;
    this.busy.set(true);
    try {
      this.attached.emit([await this.svc.fromVoice(this.roomId(), rec)]);
    } catch (e) {
      await this.ui.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  cancelRecording() {
    clearInterval(this.tick);
    this.recording.set(false);
    this.recorder.cancel();
  }
}
