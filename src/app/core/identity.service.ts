import { Injectable, signal } from '@angular/core';
import { accountFromSeedWords, generateSeedWords, validateWords } from 'nostr-tools/nip06';
import { db } from './db';

const MNEMONIC_KEY = 'identity.mnemonic';
const NAME_KEY = 'identity.name';
const NEXT_INDEX_KEY = 'identity.nextKeyIndex';

/**
 * One 12-word recovery phrase per person. Every room gets its own key,
 * derived from the phrase with a different account index (NIP-06), so:
 *  - people in one room cannot link you to your other rooms;
 *  - restoring the 12 words restores every room key.
 */
@Injectable({ providedIn: 'root' })
export class IdentityService {
  readonly ready = signal(false);
  readonly hasIdentity = signal(false);
  readonly displayName = signal('');

  private mnemonic: string | null = null;
  private cache = new Map<number, { sk: Uint8Array; pk: string }>();

  async init(): Promise<void> {
    this.mnemonic = (await db.getKv<string>(MNEMONIC_KEY)) ?? null;
    this.displayName.set((await db.getKv<string>(NAME_KEY)) ?? '');
    this.hasIdentity.set(!!this.mnemonic);
    this.ready.set(true);
  }

  /** Step 1 of setup: create words (not saved until confirmed). */
  newWords(): string {
    return generateSeedWords();
  }

  isValidWords(words: string): boolean {
    return validateWords(normalize(words));
  }

  /** Save a new or restored identity. */
  async save(words: string, name: string): Promise<void> {
    const w = normalize(words);
    if (!validateWords(w)) throw new Error('The recovery phrase is not valid.');
    await db.setKv(MNEMONIC_KEY, w);
    await db.setKv(NAME_KEY, name.trim());
    if ((await db.getKv<number>(NEXT_INDEX_KEY)) === undefined) await db.setKv(NEXT_INDEX_KEY, 1);
    this.mnemonic = w;
    this.cache.clear();
    this.displayName.set(name.trim());
    this.hasIdentity.set(true);
  }

  async setName(name: string): Promise<void> {
    await db.setKv(NAME_KEY, name.trim());
    this.displayName.set(name.trim());
  }

  /** The recovery phrase, for showing on the backup screen. */
  words(): string {
    if (!this.mnemonic) throw new Error('No identity yet');
    return this.mnemonic;
  }

  /** Reserve the next unused key index (one per room). */
  async allocateKeyIndex(): Promise<number> {
    const next = (await db.getKv<number>(NEXT_INDEX_KEY)) ?? 1;
    await db.setKv(NEXT_INDEX_KEY, next + 1);
    return next;
  }

  /** After a restore: make sure new rooms don't reuse an index. */
  async bumpKeyIndex(atLeast: number): Promise<void> {
    const next = (await db.getKv<number>(NEXT_INDEX_KEY)) ?? 1;
    if (next <= atLeast) await db.setKv(NEXT_INDEX_KEY, atLeast + 1);
  }

  key(index: number): { sk: Uint8Array; pk: string } {
    const hit = this.cache.get(index);
    if (hit) return hit;
    if (!this.mnemonic) throw new Error('No identity yet');
    const acc = accountFromSeedWords(this.mnemonic, '', index);
    const k = { sk: acc.privateKey, pk: acc.publicKey };
    this.cache.set(index, k);
    return k;
  }
}

function normalize(words: string): string {
  return words.trim().toLowerCase().split(/\s+/).join(' ');
}

/** Short code both people compare to be sure they paired with the right person. */
export async function checkCode(pubA: string, pubB: string): Promise<string> {
  const input = new TextEncoder().encode([pubA, pubB].sort().join(':'));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  return [hash[0], hash[1], hash[2]].map(b => String(b % 100).padStart(2, '0')).join('-');
}

export function uid(): string {
  return crypto.randomUUID();
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}
