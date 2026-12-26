import { Injectable, inject } from '@angular/core';
import { finalizeEvent } from 'nostr-tools/pure';
import { ConfigService } from './config.service';
import { db } from './db';
import { IdentityService, nowSec, uid } from './identity.service';
import { AttachmentKind, AttachmentRef } from './models';
import { RoomService } from './room.service';

export const MAX_VOICE_SECONDS = 120;

/**
 * Photos, files and voice messages.
 * Each file is encrypted on the device (AES-256-GCM) before upload, so the
 * storage server (Blossom) only ever sees random bytes. The key travels
 * inside the encrypted task/chat event.
 */
@Injectable({ providedIn: 'root' })
export class AttachmentService {
  private config = inject(ConfigService);
  private identity = inject(IdentityService);
  private rooms = inject(RoomService);

  async fromFile(roomId: string, file: File): Promise<AttachmentRef> {
    const room = await this.rooms.room(roomId);
    const maxMb = room.state!.settings.maxAttachmentMb;
    let blob: Blob = file;
    let mime = file.type || 'application/octet-stream';
    let kind: AttachmentKind = mime.startsWith('image/') ? 'image' : 'file';
    if (kind === 'image' && !mime.includes('gif')) {
      blob = await compressImage(file);
      mime = blob.type;
    }
    if (blob.size > maxMb * 1024 * 1024) throw new Error(`Files can be at most ${maxMb} MB in this room.`);
    return this.upload(roomId, blob, { kind, name: file.name, mime });
  }

  async fromVoice(roomId: string, rec: { blob: Blob; durationSec: number }): Promise<AttachmentRef> {
    const ext = rec.blob.type.includes('mp4') ? 'm4a' : 'webm';
    return this.upload(roomId, rec.blob, {
      kind: 'voice', name: `voice-${new Date().toISOString().slice(0, 16)}.${ext}`,
      mime: rec.blob.type, durationSec: rec.durationSec,
    });
  }

  private async upload(roomId: string, blob: Blob,
    meta: { kind: AttachmentKind; name: string; mime: string; durationSec?: number }): Promise<AttachmentRef> {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cryptoKey = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, await blob.arrayBuffer()));
    const sha256 = await sha256Hex(cipher);

    const server = this.config.config().blossomServer.replace(/\/$/, '');
    const res = await fetch(`${server}/upload`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        Authorization: await this.blossomAuth(roomId, 'upload', sha256),
      },
      body: cipher,
    });
    if (!res.ok) throw new Error(`Upload failed (${res.status}). Check the file server in Settings.`);
    const descriptor = await res.json().catch(() => ({}));

    // keep the original on this device, so the sender never has to download it
    await db.blobs.put({ sha256, blob, savedAt: Date.now() });
    return {
      id: uid(), ...meta, size: blob.size, sha256,
      url: descriptor.url ?? `${server}/${sha256}`, key: b64(key), iv: b64(iv),
    };
  }

  /** Download (or read from cache), check and decrypt an attachment. */
  async open(ref: AttachmentRef): Promise<Blob> {
    const cached = await db.blobs.get(ref.sha256);
    if (cached) return cached.blob;
    const res = await fetch(ref.url);
    if (!res.ok) throw new Error('This file is no longer available.');
    const cipher = new Uint8Array(await res.arrayBuffer());
    if ((await sha256Hex(cipher)) !== ref.sha256) throw new Error('The file was changed on the server.');
    const cryptoKey = await crypto.subtle.importKey('raw', unb64(ref.key), 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(ref.iv) }, cryptoKey, cipher);
    const blob = new Blob([plain], { type: ref.mime });
    await db.blobs.put({ sha256: ref.sha256, blob, savedAt: Date.now() });
    return blob;
  }

  /** Remove a file from the server. Blossom only lets the uploader do this. */
  async deleteRemote(roomId: string, ref: AttachmentRef): Promise<void> {
    await db.blobs.delete(ref.sha256);
    const server = this.config.config().blossomServer.replace(/\/$/, '');
    await fetch(`${server}/${ref.sha256}`, {
      method: 'DELETE', headers: { Authorization: await this.blossomAuth(roomId, 'delete', ref.sha256) },
    }).catch(() => undefined);
  }

  /** Blossom authorization: a short-lived signed event (kind 24242). */
  private async blossomAuth(roomId: string, verb: 'upload' | 'delete', sha256: string): Promise<string> {
    const room = await this.rooms.room(roomId);
    const { sk } = this.identity.key(room.keyIndex);
    const ev = finalizeEvent({
      kind: 24242, created_at: nowSec(), content: `${verb} file`,
      tags: [['t', verb], ['x', sha256], ['expiration', String(nowSec() + 300)]],
    }, sk);
    return 'Nostr ' + btoa(JSON.stringify(ev));
  }
}

// --- voice recording ---------------------------------------------------------------------------

export class VoiceRecorder {
  private rec?: MediaRecorder;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private done?: (r: { blob: Blob; durationSec: number }) => void;

  static supported(): boolean {
    return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
  }

  async start(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // iPhone records AAC (audio/mp4), Android/Chrome records Opus (audio/webm)
    const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm']
      .find(t => MediaRecorder.isTypeSupported(t));
    this.rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = e => e.data.size && this.chunks.push(e.data);
    this.rec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(this.chunks, { type: this.rec?.mimeType || 'audio/webm' });
      this.done?.({ blob, durationSec: Math.round((Date.now() - this.startedAt) / 1000) });
    };
    this.startedAt = Date.now();
    this.rec.start();
    this.timer = setTimeout(() => this.rec?.state === 'recording' && this.rec.stop(), MAX_VOICE_SECONDS * 1000);
  }

  stop(): Promise<{ blob: Blob; durationSec: number }> {
    clearTimeout(this.timer);
    return new Promise(resolve => {
      this.done = resolve;
      if (this.rec?.state === 'recording') this.rec.stop();
    });
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.done = undefined;
    if (this.rec?.state === 'recording') this.rec.stop();
  }
}

// --- helpers --------------------------------------------------------------------------------------

async function compressImage(file: File, maxSide = 1600, quality = 0.8): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', quality));
    return out && out.size < file.size ? out : file;
  } catch {
    return file;
  }
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
}

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
