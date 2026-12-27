# Family Tasks

A private app for tasks, chats, photos, files and voice messages, organised in **rooms**
(Family, Workplace, Friends…). It has no central server and no database: each phone keeps its
own data, and changes travel **end-to-end encrypted** through public Nostr relays.

It runs as an installable web app (PWA) on iPhone, iPad, Android and computers, and as an Android
app (APK) built from the same code. It needs no app store, no Mac, no phone number and no SIM card.

---

## 1. Run it on your computer

Needs **Node.js 22 or later** (`node -v`).

```bash
cd C:\CodeRepo\UZ\TaskApp
npm install
npm start
```

Open http://localhost:4200. In IntelliJ: **File → Open** the folder, then run the `start` npm script.
`localhost:4200` only works while `npm start` is running.

To try two people on one computer, use a second browser profile and set up a second person there.
Don't use a private/incognito window: its storage is deleted when it closes.

### Test without the internet (optional)

```bash
npm run dev:relay
```

This starts a local relay (`ws://localhost:7777`) and a file server (`http://localhost:7778`).
In the app, go to **Settings → Servers**: set the relay to `ws://localhost:7777` and the file servers to
`http://localhost:7778`, then save. Do this on each test profile.

### Tests

```bash
npm test
```

The tests check the room rules (who can read which chat, who can edit or delete tasks), the
encryption round trip, repeating tasks and key derivation.

---

## 2. Publish the web app (GitHub Pages)

The web app is published at **https://umarzubair105.github.io/TaskApp/**. The workflow
`.github/workflows/deploy.yml` builds and publishes it on every push to `main`.

### One-time setup

1. The workflow file must be at `.github/workflows/deploy.yml`.
2. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. With a free GitHub account the repository must be public. That's safe: the code has no secrets, and
   your family's data never goes to GitHub.

### Every update

```bash
npm test
git add .
git commit -m "Describe the change"
git push
```

Watch the **Actions** tab on GitHub (about 2 minutes). Open apps update themselves: they check for a new
version when opened, when they come back to the screen and every 30 minutes, then show "Updating to the
latest version…" and reload. Nothing is lost, because all data is on the device and unsent changes wait in
the outbox. **Settings → App version** shows which version a device is running.

Devices that still run a version from before automatic updates (before 27 December 2026) need one manual
refresh: close the app completely (swipe it away from the recent apps) and open it again, or pull down to
refresh in the browser. If it still shows the old version, open it once more.

Keep the same address once the family uses the app. A new address is a new site with empty storage,
and everyone would have to restore with their 12 words.

### Install on phones

- **iPhone / iPad:** open the link in **Safari** → Share → **Add to Home Screen**
- **Android:** open the link in **Chrome** → menu → **Install app** (or use the Android app below)

---

## 3. Android app (APK)

The Android app is the **same code** as the web app, wrapped by **Capacitor**. The only differences
are in `src/app/core/platform.ts`:

| | Web app (PWA) | Android app |
|---|---|---|
| Download an attachment | Normal browser download | Android share sheet (save to Files/Drive, open in another app) |
| "Share my code" | Browser share, or copy the link | Android share sheet with the QR picture |
| Offline cache (service worker) | On | Off (the app's files are already on the phone) |
| Join links | This site's address | Always the public address (`PUBLIC_APP_URL` in `platform.ts`) |

Everyone can mix versions: Android-app users, iPhone web-app users and laptop users are in the same rooms.

### What you need (one time)

- **Android Studio**, from https://developer.android.com/studio. It includes the Android SDK and Java.
- Node.js 22 or later. The project uses Capacitor 8. Capacitor 9 needs Node 24; to move to it later,
  install Node 24 and change all `@capacitor/*` versions in `package.json` to `^9`, then `npm install`.

### First time: create the Android project

```bash
npm install
npm run android:add
```

This builds the web app, creates the `android/` folder (a normal Android Studio project) and adds the
permissions the app needs (camera for QR codes, microphone for voice messages). Commit the `android/`
folder to Git. It has its own `.gitignore`, so build outputs stay out.

You only do this once. If `android/` already exists, skip to the next step.

### Every change: update the Android app

```bash
npm run android:sync
npm run android:open
```

- `android:sync` rebuilds the web app, copies it into `android/` and checks the permissions.
- `android:open` opens the project in Android Studio.

**Try it on your phone:** on the phone, turn on **Settings → About phone → tap "Build number" 7 times**,
then **Developer options → USB debugging**. Connect it by USB and press **Run ▶** in Android Studio.

### Build the APK for the family

1. Increase the version in `android/app/build.gradle` for every release you share:
   ```gradle
   versionCode 2        // whole number, +1 every release
   versionName "1.1"    // what people see
   ```
   Android refuses to install an update with the same or a lower `versionCode`.
2. In Android Studio: **Build → Generate Signed App Bundle / APK → APK → Next**.
3. First time: **Create new…** key store. Choose a password, and **back up the key store file and its
   passwords**. Every future update must be signed with the same key, or phones won't accept it as an update.
4. Choose **release** and finish. The APK is in `android/app/release/app-release.apk`.
5. Send the APK to the family (WhatsApp, Google Drive…). On their phone they open it and allow
   "Install unknown apps" for the app they opened it from.

Google is introducing developer verification for apps installed outside the Play Store, worldwide from
January 2027. After that, register for a (free) hobbyist developer account in the Android Developer
Console to keep sharing the APK. Check the current rules at https://developer.android.com/developer-verification.

### Moving from the web app to the Android app

The Android app and the browser keep **separate** data. On first start of the Android app, choose
**Restore with my 12 words**: your rooms come back.

### Android problems

| Problem | Fix |
|---|---|
| Android Studio shows Gradle errors after opening | Let it finish syncing; accept any "Upgrade" or "Install missing SDK" suggestions, then **File → Sync Project with Gradle Files** |
| Old version of the app after a change | Run `npm run android:sync` again before pressing Run |
| Camera or microphone doesn't work | Check that `npm run android:sync` printed "permissions are already in place", and allow the permission on the phone when asked |
| The app's header is under the status bar | Change `SystemBars.insetsHandling` in `capacitor.config.ts` to `'css'`, then `npm run android:sync` |
| Phone says "App not installed" for an update | The `versionCode` wasn't increased, or the APK was signed with a different key |

---

## 4. Quick reference: what to run

| I want to… | Run |
|---|---|
| Work on the app on my computer | `npm start` → http://localhost:4200 |
| Check nothing is broken | `npm test` |
| Publish the web app | `git add .` → `git commit -m "…"` → `git push` |
| Create the Android project (once) | `npm run android:add` |
| Update the Android app after a change | `npm run android:sync` → `npm run android:open` → **Run ▶** |
| Make an APK for the family | `npm run android:sync` → raise `versionCode` → Android Studio: **Build → Generate Signed APK** |

A typical change, start to finish:

```bash
npm start                     # make and try the change in the browser (Ctrl+C to stop)
npm test                      # check the rules still pass
git add .
git commit -m "My change"
git push                      # the web app updates on GitHub Pages
npm run android:sync          # then in Android Studio: Run, or build a new signed APK
```

---

## 5. How to use it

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
4. **Finding your way:** someone in only one room goes straight to it when the app opens. Each room opens on
   **Home**, which shows *My tasks* (open tasks for you or your groups, overdue and high-priority marked)
   and *Unread chats*. The bar at the bottom switches between **Home**, **Tasks**, **Chats** and **Members**,
   with counts of your open tasks and unread messages. The **⋮** menu at the top has New task, All rooms,
   Sync now and Settings (admins also get Add member and Manage room). A chat counts as read on a device
   once it has been opened there.
5. **Tasks:** anyone can create tasks (an admin can switch this off). You can assign a task to a person
   or to a group ("anyone in Boys"). In a group, the first person to tap **I'll do it** takes it.
   Tasks have status, priority, a due date, repeat options, attachments, comments and full history.
6. **Chats:** group chats, plus a private chat with each member. Photos, files and voice messages
   work in chats and on tasks. Tap a message → **Make a task from this message**. The phone and camera
   buttons start a Jitsi voice or video call and post the link.
7. **Admins** (open the room → ⋮ → Manage room): rename the room, set rules, manage groups, delete old done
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

## 6. How it works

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
  platform.ts           the only web-vs-Android differences
src/app/pages/          the screens (Ionic + Angular, standalone components)
capacitor.config.ts     Android app settings (app id, name, web build folder)
android/                Android Studio project (created by npm run android:add)
tools/dev-relay.mjs     local relay + file server for development
tools/android-setup.mjs adds the Android permissions (run by the android:* scripts)
.github/workflows/      GitHub Pages deployment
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

## 7. Limits and next steps

- **Notifications while the app is closed** need a small push service, which is *not included yet*.
  Today, notifications appear while the app is running (also in the background on Android).
  The planned design: a tiny Spring Boot service that only receives "wake up device X" requests and
  sends a notification with no content ("New message in Family").
- **Public servers:** the defaults are three public relays, `nostr.download` for files and `meet.jit.si`
  for calls. Public relays may delete old events after some time, and meet.jit.si may ask the first person
  in a call to sign in. You can change all of these in **Settings → Servers**. Everyone in a room needs
  at least one relay in common.
- **File servers must accept any file type.** Attachments are encrypted before upload, so to a server
  they look like random data. Most public Blossom servers only accept photos and videos and refuse them:
  `blossom.primal.net` (fails or times out with 504), `cdn.nostrcheck.me` and `blossom.band` (415).
  `nostr.download` accepts them (tested December 2026). You can list several file servers, one per line:
  the app tries them in order and skips one that refuses or doesn't answer. For full control, run your own
  Blossom server and put it first in the list.
- **Upload speed:** large files can take a while on a slow connection (a 2 MB test took about 40 seconds).
  Photos are shrunk before upload and voice messages are recorded at low bit rate to keep them small.
- **Deleting files:** a file server only lets the person who uploaded a file delete it. When an admin
  deletes a task, its files disappear from every device, but a file uploaded by someone else stays on
  the server (still encrypted) until the server's own retention removes it.
- **Key storage:** the key is stored in the app's storage on the device (browser storage for the web app,
  the app's private storage for the Android app). Keep the 12 words safe in any case. A later version
  could move the key into the Android Keystore.
- **iPhone app:** iPhone users use the web app. A native iPhone app would need a Mac (or a cloud Mac)
  and an Apple Developer account.
- **Removing a member** stops them from receiving anything new. It cannot delete what is already on their device.
