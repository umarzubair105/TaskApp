import { Injectable, signal } from '@angular/core';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { getPublicKey } from 'nostr-tools/pure';
import { generateSeedWords, validateWords } from 'nostr-tools/nip06';
import { db } from './db';

const MNEMONIC_KEY = 'identity.mnemonic';
const NAME_KEY = 'identity.name';
const USED_INDEXES_KEY = 'identity.usedIndexes';

/** Key #0 is the person's private "home" key: never used in a room, only between their own devices. */
export const HOME_KEY_INDEX = 0;
/** Indexes 1–999 were used by early versions (one after another); new keys are random above this. */
const RANDOM_MIN = 1000;
const RANDOM_MAX = 2_000_000_000; // below the 2^31 limit for hardened key paths

/**
 * One 12-word recovery phrase per person. Every room gets its own key,
 * derived from the phrase with a different account index (NIP-06 path
 * m/44'/1237'/<index>'/0/0), so:
 *  - people in one room cannot link you to your other rooms;
 *  - restoring the 12 words restores every room key.
 * Room key indexes are random, so two devices of the same person never pick the same one.
 */
@Injectable({ providedIn: 'root' })
export class IdentityService {
  readonly ready = signal(false);
  readonly hasIdentity = signal(false);
  readonly displayName = signal('');

  private mnemonic: string | null = null;
  private root: HDKey | null = null;     // computed once: turning words into a seed is slow
  private cache = new Map<number, { sk: Uint8Array; pk: string }>();

  async init(): Promise<void> {
    this.setMnemonic((await db.getKv<string>(MNEMONIC_KEY)) ?? null);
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
    this.setMnemonic(w);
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

  /** Reserve a new, random key index (one per room or join code). */
  async allocateKeyIndex(): Promise<number> {
    const used = new Set(await this.usedIndexes());
    let index: number;
    do {
      const r = crypto.getRandomValues(new Uint32Array(1))[0];
      index = RANDOM_MIN + (r % (RANDOM_MAX - RANDOM_MIN));
    } while (used.has(index));
    await this.markUsed([index]);
    return index;
  }

  /** Remember indexes used on this or another of my devices, so they are never handed out again. */
  async markUsed(indexes: number[]): Promise<void> {
    const used = new Set(await this.usedIndexes());
    indexes.forEach(i => used.add(i));
    await db.setKv(USED_INDEXES_KEY, [...used]);
  }

  async usedIndexes(): Promise<number[]> {
    return (await db.getKv<number[]>(USED_INDEXES_KEY)) ?? [];
  }

  homeKey(): { sk: Uint8Array; pk: string } {
    return this.key(HOME_KEY_INDEX);
  }

  key(index: number): { sk: Uint8Array; pk: string } {
    const hit = this.cache.get(index);
    if (hit) return hit;
    if (!this.root) throw new Error('No identity yet');
    const sk = this.root.derive(`m/44'/1237'/${index}'/0/0`).privateKey;
    if (!sk) throw new Error('Could not create key');
    const k = { sk, pk: getPublicKey(sk) };
    this.cache.set(index, k);
    return k;
  }

  private setMnemonic(words: string | null) {
    this.mnemonic = words;
    this.cache.clear();
    this.root = words ? HDKey.fromMasterSeed(mnemonicToSeedSync(words)) : null;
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
