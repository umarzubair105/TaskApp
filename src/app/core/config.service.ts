import { Injectable, signal } from '@angular/core';
import { db } from './db';

export interface AppConfig {
  /** Nostr relays that carry the encrypted events. Use 2–4. */
  relays: string[];
  /** Blossom server that stores encrypted attachments. */
  blossomServer: string;
  /** Jitsi Meet server used for video/voice calls. */
  jitsiServer: string;
  /** Optional push service (see README). Empty = no push. */
  pushServer: string;
}

export const DEFAULT_CONFIG: AppConfig = {
  relays: ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'],
  blossomServer: 'https://blossom.primal.net',
  jitsiServer: 'https://meet.jit.si',
  pushServer: '',
};

@Injectable({ providedIn: 'root' })
export class ConfigService {
  readonly config = signal<AppConfig>(DEFAULT_CONFIG);

  async init(): Promise<void> {
    const saved = await db.getKv<Partial<AppConfig>>('config');
    this.config.set({ ...DEFAULT_CONFIG, ...(saved ?? {}) });
  }

  async update(patch: Partial<AppConfig>): Promise<void> {
    const next = { ...this.config(), ...patch };
    this.config.set(next);
    await db.setKv('config', next);
  }
}
