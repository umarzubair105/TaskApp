import { Injectable, inject, signal } from '@angular/core';
import { SimplePool } from 'nostr-tools/pool';
import type { Event as NostrEvent } from 'nostr-tools/core';
import { unwrapEvent, wrapManyEvents } from 'nostr-tools/nip59';
import { ConfigService } from './config.service';
import { APP_EVENT_KIND, AppEvent, Hex } from './models';

const GIFT_WRAP_KIND = 1059;

export interface IncomingEvent {
  wrapId: string;       // id of the outer gift wrap (for de-duplication)
  rumorId: string;      // id of the inner event, same for every recipient
  sender: Hex;          // authenticated sender (the seal is signed by them)
  recipient: Hex;       // which of my keys it was addressed to
  createdAt: number;    // real creation time (from the inner event)
  payload: AppEvent;
}

/**
 * Transport over Nostr relays using NIP-59 gift wraps:
 *  - content is NIP-44 encrypted for each recipient;
 *  - relays see only a random one-time key and the recipient tag,
 *    not who sent it, what kind of message it is or when it was written.
 */
@Injectable({ providedIn: 'root' })
export class NostrService {
  private config = inject(ConfigService);
  private pool = new SimplePool({ enableReconnect: true });
  readonly connected = signal(false);

  private relays(): string[] {
    return this.config.config().relays;
  }

  /**
   * Encrypt and publish one app event to all recipients (plus a copy for the
   * sender's own key, so other devices restored from the same phrase get it).
   * Throws if any recipient's copy was accepted by no relay at all.
   */
  async send(payload: AppEvent, senderSk: Uint8Array, recipients: Hex[], senderPk: Hex): Promise<void> {
    const others = [...new Set(recipients)].filter(r => r !== senderPk);
    const wraps = others.length
      ? wrapManyEvents(this.template(payload), senderSk, others)
      : wrapManyEvents(this.template(payload), senderSk, [senderPk]).slice(0, 1);

    const results = await Promise.all(
      wraps.map(w => Promise.any(this.pool.publish(this.relays(), w)).then(() => true, () => false)),
    );
    this.connected.set(results.some(Boolean));
    if (results.some(ok => !ok)) throw new Error('Not all copies could be delivered to a relay');
  }

  /**
   * Listen for events addressed to any of my keys.
   * Gift wraps carry a randomised timestamp up to 2 days in the past,
   * so callers should pass `since` with a few days of margin.
   */
  subscribe(
    myKeys: Map<Hex, Uint8Array>,
    since: number,
    onEvent: (e: IncomingEvent) => void,
    onCaughtUp?: () => void,
  ): { close: () => void } {
    const pubkeys = [...myKeys.keys()];
    if (pubkeys.length === 0) return { close: () => {} };

    return this.pool.subscribe(this.relays(), { kinds: [GIFT_WRAP_KIND], '#p': pubkeys, since }, {
      onevent: (wrap: NostrEvent) => {
        const recipient = wrap.tags.find(t => t[0] === 'p')?.[1];
        const sk = recipient ? myKeys.get(recipient) : undefined;
        if (!recipient || !sk) return;
        try {
          const rumor = unwrapEvent(wrap, sk);
          if (rumor.kind !== APP_EVENT_KIND) return;
          if (rumor.content.length > 200_000) return; // ignore absurdly large payloads
          onEvent({
            wrapId: wrap.id,
            rumorId: rumor.id,
            sender: rumor.pubkey,
            recipient,
            createdAt: rumor.created_at,
            payload: JSON.parse(rumor.content) as AppEvent,
          });
          this.connected.set(true);
        } catch {
          // not for us, tampered with, or not valid JSON: ignore
        }
      },
      oneose: () => onCaughtUp?.(),
    });
  }

  private template(payload: AppEvent) {
    return { kind: APP_EVENT_KIND, content: JSON.stringify(payload), tags: [] as string[][] };
  }
}
