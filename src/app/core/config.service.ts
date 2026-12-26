import { Injectable, signal } from '@angular/core';
import { db } from './db';

export interface AppConfig {
  /** Nostr relays that carry the encrypted events. Use 2–4. */
  relays: string[];
  /**
   * Blossom file servers for encrypted attachments, tried in this order.
   * They must accept any file type: attachments are encrypted, so a server
   * that only takes photos/videos refuses them.
   */
  blossomServers: string[];
  /** Jitsi Meet server used for video/voice calls. */
  jitsiServer: string;
  /** Optional push service (see README). Empty = no push. */
  pushServer: string;
}

export const DEFAULT_CONFIG: AppConfig = {
  relays: ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'],
  blossomServers: ['https://nostr.download'],
  jitsiServer: 'https://meet.jit.si',
  pushServer: '',
};

/** File servers that are known to refuse encrypted files (media-only). */
const MEDIA_ONLY_SERVERS = ['https://blossom.primal.net', 'https://cdn.nostrcheck.me', 'https://blossom.band'];

@Injectable({ providedIn: 'root' })
export class ConfigService {
  readonly config = signal<AppConfig>(DEFAULT_CONFIG);

  async init(): Promise<void> {
    const saved = (await db.getKv<Partial<AppConfig> & { blossomServer?: string }>('config')) ?? {};
    this.config.set(migrate(saved));
  }

  async update(patch: Partial<AppConfig>): Promise<void> {
    const next = { ...this.config(), ...patch };
    this.config.set(next);
    await db.setKv('config', next);
  }
}

/**
 * Older versions saved one file server (`blossomServer`), by default blossom.primal.net,
 * which refuses encrypted files. Turn that into the new list and drop media-only servers.
 */
function migrate(saved: Partial<AppConfig> & { blossomServer?: string }): AppConfig {
  const { blossomServer, ...rest } = saved;
  let servers = rest.blossomServers ?? (blossomServer ? [blossomServer] : []);
  servers = servers.map(s => s.trim().replace(/\/$/, '')).filter(s => s && !MEDIA_ONLY_SERVERS.includes(s));
  return {
    ...DEFAULT_CONFIG,
    ...rest,
    blossomServers: servers.length ? servers : DEFAULT_CONFIG.blossomServers,
  };
}
