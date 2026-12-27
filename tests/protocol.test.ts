// Run with: npm run test:protocol
// Checks the room rules and the encryption round-trip without any relay.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountFromSeedWords, generateSeedWords } from 'nostr-tools/nip06';
import { unwrapEvent, wrapManyEvents } from 'nostr-tools/nip59';
import * as rules from '../src/app/core/rules';
import { APP_EVENT_KIND, Task } from '../src/app/core/models';

let n = 0;
const id = () => `g${++n}`;
const dadWords = generateSeedWords();
const dad = accountFromSeedWords(dadWords, '', 1);
const mom = accountFromSeedWords(generateSeedWords(), '', 1);
const son = accountFromSeedWords(generateSeedWords(), '', 1);
const girl = accountFromSeedWords(generateSeedWords(), '', 1);

function familyRoom() {
  const s = rules.newRoomState('room1', 'Family', 'family', { pubkey: dad.publicKey, name: 'Dad', isAdmin: true, joinedAt: 0 }, id);
  const [family, boys, girls, parents] = s.groups;
  s.members.push(
    { pubkey: mom.publicKey, name: 'Mom', isAdmin: true, joinedAt: 0 },
    { pubkey: son.publicKey, name: 'Son', isAdmin: false, joinedAt: 0 },
    { pubkey: girl.publicKey, name: 'Girl', isAdmin: false, joinedAt: 0 },
  );
  boys.members.push(son.publicKey);
  girls.members.push(girl.publicKey);
  parents.members.push(mom.publicKey);
  return { s, family, boys, girls, parents };
}

test('chat visibility follows the family rules', () => {
  const { s, family, boys, parents } = familyRoom();
  const set = (a: string[]) => new Set(a);
  assert.equal(rules.conversationReaders(s, rules.groupConversation(family.id)).length, 4);
  assert.deepEqual(set(rules.conversationReaders(s, rules.groupConversation(boys.id))), set([son.publicKey, dad.publicKey, mom.publicKey]));
  assert.deepEqual(set(rules.conversationReaders(s, rules.groupConversation(parents.id))), set([dad.publicKey, mom.publicKey]));
  // direct messages between the kids: only the two kids
  assert.deepEqual(set(rules.conversationReaders(s, rules.dmConversation(son.publicKey, girl.publicKey))), set([son.publicKey, girl.publicKey]));
  // kids can't see or post in Parents
  assert.ok(!rules.canPostIn(s, son.publicKey, rules.groupConversation(parents.id)));
  assert.ok(!rules.visibleGroups(s, son.publicKey).some(g => g.id === parents.id));
  assert.ok(rules.adminsWatching(s, rules.groupConversation(boys.id)));
  assert.ok(!rules.adminsWatching(s, rules.groupConversation(family.id)));
});

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1', roomId: 'room1', title: 'Clean room', description: '', assignee: { kind: 'member', id: son.publicKey },
    status: 'TODO', priority: 'NORMAL', recurrence: 'NONE', createdBy: dad.publicKey, createdAt: 1, updatedAt: 1,
    updatedBy: dad.publicKey, attachments: [], ...over,
  };
}

test('task edits: assignee can only update progress, newest wins', () => {
  const { s } = familyRoom();
  const t = task();
  const sonEdit = rules.mergeTask(s, son.publicKey, t, { ...t, title: 'Hacked', status: 'DONE', updatedAt: 2, updatedBy: son.publicKey });
  assert.equal(sonEdit?.title, 'Clean room');
  assert.equal(sonEdit?.status, 'DONE');
  const old = rules.mergeTask(s, dad.publicKey, { ...t, updatedAt: 5 }, { ...t, title: 'Old', updatedAt: 3 });
  assert.equal(old, null);
  // the girl can't see a task assigned to the son, so she can't edit it
  assert.equal(rules.mergeTask(s, girl.publicKey, t, { ...t, status: 'DONE', updatedAt: 9, updatedBy: girl.publicKey }), null);
  // anyone may create (room default), but only as themselves
  assert.ok(rules.mergeTask(s, girl.publicKey, undefined, task({ id: 't2', createdBy: girl.publicKey, updatedBy: girl.publicKey })));
  assert.equal(rules.mergeTask(s, girl.publicKey, undefined, task({ id: 't3', createdBy: dad.publicKey, updatedBy: girl.publicKey })), null);
  assert.ok(rules.canDeleteTask(s, mom.publicKey));
  assert.ok(!rules.canDeleteTask(s, son.publicKey));
});

test('group tasks are visible to group members and admins only', () => {
  const { s, boys } = familyRoom();
  const t = task({ assignee: { kind: 'group', id: boys.id } });
  assert.ok(rules.canSeeTask(s, son.publicKey, t));
  assert.ok(rules.canSeeTask(s, mom.publicKey, t));
  assert.ok(!rules.canSeeTask(s, girl.publicKey, t));
});

test('recurring tasks get one predictable next occurrence', () => {
  const { s } = familyRoom();
  const t = task({ recurrence: 'WEEKLY', dueDate: '2027-01-04', status: 'DONE' });
  const next = rules.nextOccurrence(t, son.publicKey, 10)!;
  assert.equal(next.id, 't1:2027-01-11');
  assert.equal(next.status, 'TODO');
  assert.ok(rules.mergeTask(s, son.publicKey, undefined, next, t));
  assert.equal(rules.nextOccurrence(next, son.publicKey, 11)!.id, 't1:2027-01-18');
});

test('room record changes only from admins and only forward', () => {
  const { s } = familyRoom();
  const byKid = { ...s, version: 2, updatedBy: son.publicKey };
  assert.ok(!rules.acceptRoomState(s, byKid, son.publicKey));
  const byMom = { ...s, version: 2, updatedBy: mom.publicKey };
  assert.ok(rules.acceptRoomState(s, byMom, mom.publicKey));
  assert.ok(!rules.acceptRoomState(byMom, { ...s, version: 2, updatedBy: dad.publicKey }, dad.publicKey));
});

test('encrypted round trip: only recipients can read, sender is authenticated, relays see no sender', () => {
  const payload = { type: 'chat.message', text: 'hello' };
  const wraps = wrapManyEvents({ kind: APP_EVENT_KIND, content: JSON.stringify(payload), tags: [] },
    son.privateKey, [girl.publicKey]);
  assert.equal(wraps.length, 2); // girl + son's own copy
  const forGirl = wraps.find(w => w.tags.some(t => t[1] === girl.publicKey))!;
  assert.notEqual(forGirl.pubkey, son.publicKey);          // outer event signed by a throwaway key
  assert.ok(!forGirl.content.includes('hello'));
  const rumor = unwrapEvent(forGirl, girl.privateKey);
  assert.equal(rumor.pubkey, son.publicKey);
  assert.deepEqual(JSON.parse(rumor.content), payload);
  assert.throws(() => unwrapEvent(forGirl, dad.privateKey)); // parents can't read the kids' private chat
});

test('one recovery phrase gives a different key per room, and restores them', () => {
  const room1 = accountFromSeedWords(dadWords, '', 1).publicKey;
  const room2 = accountFromSeedWords(dadWords, '', 2).publicKey;
  assert.notEqual(room1, room2);
  assert.equal(accountFromSeedWords(dadWords, '', 2).publicKey, room2);
});

test('fast key derivation matches the standard (NIP-06) keys, including random high indexes', async () => {
  const { HDKey } = await import('@scure/bip32');
  const { mnemonicToSeedSync } = await import('@scure/bip39');
  const { getPublicKey } = await import('nostr-tools/pure');
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(dadWords));
  for (const i of [0, 1, 7, 123_456_789, 1_999_999_999]) {
    const sk = root.derive(`m/44'/1237'/${i}'/0/0`).privateKey!;
    assert.equal(getPublicKey(sk), accountFromSeedWords(dadWords, '', i).publicKey);
  }
});

test('dashboard: my open tasks and unread chats follow the visibility rules', () => {
  const { s, boys, parents } = familyRoom();
  const tasks = [
    task({ id: 'a', title: 'mine', assignee: { kind: 'member', id: son.publicKey } }),
    task({ id: 'b', title: 'boys, unclaimed', assignee: { kind: 'group', id: boys.id }, priority: 'HIGH' }),
    task({ id: 'c', title: 'boys, claimed by other', assignee: { kind: 'group', id: boys.id }, claimedBy: dad.publicKey }),
    task({ id: 'd', title: 'done', status: 'DONE' }),
    task({ id: 'e', title: 'for girl', assignee: { kind: 'member', id: girl.publicKey } }),
  ];
  assert.deepEqual(rules.myOpenTasks(s, son.publicKey, tasks).map(t => t.id), ['b', 'a']); // high priority first

  const msg = (id: string, conv: string, author: string, at: number) =>
    ({ id, roomId: 'room1', conversationId: conv, author, text: id, attachments: [], createdAt: at });
  const parentsChat = rules.groupConversation(parents.id);
  const boysChat = rules.groupConversation(boys.id);
  const kidsDm = rules.dmConversation(son.publicKey, girl.publicKey);
  const messages = [
    msg('m1', boysChat, dad.publicKey, 10), msg('m2', boysChat, dad.publicKey, 20), msg('m3', boysChat, son.publicKey, 30),
    msg('m4', parentsChat, mom.publicKey, 40), msg('m5', kidsDm, girl.publicKey, 50),
  ];
  const forSon = rules.unreadChats(s, son.publicKey, messages, { [boysChat]: 10 });
  assert.deepEqual(forSon.map(u => [u.conversationId, u.count]), [[kidsDm, 1], [boysChat, 1]]); // not Parents, not own messages
  const forDad = rules.unreadChats(s, dad.publicKey, messages);
  assert.ok(!forDad.some(u => u.conversationId === kidsDm));                     // private chat stays private
  assert.ok(forDad.some(u => u.conversationId === parentsChat && u.count === 1));
});
