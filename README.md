# Family Tasks

A private app for tasks, chats, photos, files and voice messages, organised in **rooms**
(Family, Workplace, Friends…). It has no central server and no database: each phone keeps its
own data, and changes travel **end-to-end encrypted** through public Nostr relays.

It is an installable web app (PWA) for iPhone, iPad and Android phones and tablets.
It needs no app store, no Mac, no phone number and no SIM card.

---

## 1. Run it on your computer

Needs **Node.js 22 or later** (`node -v`).

```bash
cd C:\CodeRepo\UZ\TaskApp
npm install
npm start
```

Open http://localhost:4200. In IntelliJ: **File → Open** the folder, then run the `start` npm script.

To try two people on one computer, open a second browser profile or a private window, and set
up a second person there.

### Test without the internet (optional)

```bash
npm run dev:relay
```

This starts a local relay (`ws://localhost:7777`) and a file server (`http://localhost:7778`).
In the app, go to **Settings → Servers**, enter those two addresses and save. Do this on each test profile.

### Tests

```bash
npm test
```

The tests check the room rules (who can read which chat, who can edit or delete tasks), the
encryption round trip, repeating tasks and key derivation.

---

## 2. Put it online for the family

The app is just static files. Build it:

```bash
npm run build
```

Upload the contents of `dist/taskapp/browser/` to any static host with **HTTPS**. HTTPS is required for
the camera, the microphone and installing the app. Free options:

- **Netlify:** drag the `browser` folder onto https://app.netlify.com/drop
- **GitHub Pages:** push the folder to a repository and turn on Pages
- **Firebase Hosting:** `firebase deploy`

URLs use `#/…`, so no server rewrite rules are needed, and the app works in a sub-folder too.

### Install on phones

- **iPhone / iPad:** open the link in **Safari** → Share → **Add to Home Screen**
- **Android:** open the link in **Chrome** → menu → **Install app**

---

## 3. How to use it

1. **First start:** enter your name. The app creates your key and shows **12 words**. Write them
   on paper. The app asks for 3 of them to make sure.
2. **Create a room** with the **+** button. The *Family* template creates the groups
   Family, Boys, Girls and Parents.
3. **Add people:**
   - On the new member's phone: **Rooms → Join a room**. It shows a QR code.
   - On your phone: open the room → **Members → Add member** → scan the code. If they are somewhere
     else, they tap **Share my code** and you use **Scan a picture** or paste the link.
   - Choose their groups (for example *Boys*). For your wife, also turn on **Make admin** and tick *Parents*.
   - Both phones show the same **check code**. Compare it (in person or on a call), then the member taps **Accept**.
4. **Tasks:** anyone can create tasks (an admin can switch this off). You can assign a task to a person
   or to a group ("anyone in Boys"). In a group, the first person to tap **I'll do it** takes it.
   Tasks have status, priority, a due date, repeat options, attachments, comments and full history.
5. **Chats:** group chats, plus a private chat with each member. Photos, files and voice messages
   work in chats and on tasks. Tap a message → **Make a task from this message**. The phone and camera
   buttons start a Jitsi voice or video call and post the link.
6. **Admins** (open the room → ⚙): rename the room, set rules, manage groups, delete old done
   tasks (or turn on automatic clean-up), or delete the room.

### Who can see what (Family template)

| Chat | Visible to |
|---|---|
| Family | Everyone |
| Boys | The boys + admins (parents) |
| Girls | The girls + admins (parents) |
| Parents | Only the parents |
| Private chat between two people | Only those two |

Kids see a notice in the Boys and Girls chats: *"Parents can see this chat"*. Admins can change
"Admins can read" for each group.

### Several devices (phone + laptop) and changing phones

Set up every device with the **same 12 words** (**Restore with my 12 words**). All of them act as the same person:

- Everything sent to you reaches all your devices, and what you send from one appears on the others.
- A room you create, join or leave on one device is picked up by your other devices within seconds.
- A join code made on one device works for all of them. Accept the invitation on any one device, and
  the others join too.
- If a room is ever missing on a device: **Settings → Find my rooms**.

How it works: each room uses its own key, derived from your 12 words with a random number. Whenever a
device starts or stops using a room key, it leaves an encrypted note on your private "home key"
(key #0, never used in rooms). Your other devices read the note and start listening on that key.
Server settings, unread counts and notifications stay per device.

---

## 4. How it works

```
src/app/core/
  models.ts             data model + wire protocol (the JSON inside encrypted events)
  rules.ts              pure permission and visibility rules (tested in tests/)
  identity.service.ts   12 words → one key per room (NIP-06), check codes
  nostr.service.ts      gift-wrapped (NIP-59), NIP-44 encrypted events over relays
  sync.service.ts       offline outbox, live subscription, checks every incoming event
  room.service.ts       rooms, pairing, members, groups, admins
  task.service.ts       tasks, repeating tasks, comments, deletion, clean-up
  chat.service.ts       conversations, messages, Jitsi call links
  attachment.service.ts AES-256-GCM encrypted files on a Blossom server, voice recorder
  notify.service.ts     system notifications
  db.ts                 IndexedDB (Dexie): everything the screens show
src/app/pages/          the screens (Ionic + Angular, standalone components)
tools/dev-relay.mjs     local relay + file server for development
```

- **Offline-first:** every change is written to the local database first, then queued in an outbox.
  The outbox is sent when the device is online: when the app opens, when the connection comes back,
  and every minute.
- **Rules are checked on every device.** An incoming change is accepted only if the room rules allow it.
  For example, only admins can change the room or delete tasks, and assignees can only update progress.
- **Encryption:** each event is encrypted separately for each reader. Relays see a random one-time
  sender key and the recipient. They don't see who sent it, what it is, or when exactly it was written.
- **Conflicts:** the newest update wins.

---

## 5. Limits and next steps

- **Notifications while the app is closed** need a small push service, which is *not included yet*.
  Today, notifications appear while the app is running (also in the background on Android).
  The planned design: a tiny Spring Boot service that only receives "wake up device X" requests and
  sends a notification with no content ("New message in Family").
- **Public servers:** the defaults are three public relays, `blossom.primal.net` for files and `meet.jit.si`
  for calls. Public relays may delete old events after some time, and meet.jit.si may ask the first person
  in a call to sign in. You can change all of these in **Settings → Servers**. Everyone in a room needs
  at least one relay in common.
- **Deleting files:** a file server only lets the person who uploaded a file delete it. When an admin
  deletes a task, its files disappear from every device, but a file uploaded by someone else stays on
  the server (still encrypted) until the server's own retention removes it.
- **Key storage:** in a PWA, the key is stored in the browser's storage on the device. The app asks the
  browser to keep it ("persistent storage"), but keep the 12 words safe in any case. A native build
  (Capacitor) can later move the key into the iOS Keychain or Android Keystore.
- **Removing a member** stops them from receiving anything new. It cannot delete what is already on their device.
