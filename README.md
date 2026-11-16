# The Void

## Application Name
**The Void**

## Description
The Void is a moody decision-making web app for users who want a quick answer to a question. It lets people ask for guidance, review past answers, and interact with the app through touch, voice, or motion controls.

## PWA Features
This app includes the following Progressive Web App features:

- **Installable app** via `manifest.json` with standalone display settings and app icons
- **Offline support** using a service worker and cached core assets
- **Offline fallback page** when the app is unavailable
- **Online history storage** in Firebase Firestore, protected by anonymous Firebase Authentication
- **Offline history CRUD** in IndexedDB, with a persistent queue that synchronizes on reconnect
- **Persistent settings** through `localStorage`
- **Web Speech API support** for read-aloud answers and voice dictation
- **DeviceMotion support** for shake-to-answer interactions
- **Haptic feedback** for supported devices
- **Responsive UI** that adapts between desktop and mobile layouts

## Run and configure Firebase

The app remains a static site: deploy the HTML, `assets`, manifest, and service worker together, including the committed `assets/js/storage.bundle.js`. Use HTTPS or localhost, not `file://`; service workers, client UUIDs, and Web Locks require a secure context. Current Chromium, Firefox, and Safari/WebKit support the required storage and synchronization APIs.

1. Create a project in the [Firebase Console](https://console.firebase.google.com/) and register a **Web app**.
2. Create a **Cloud Firestore** database in production mode. Under **Authentication > Sign-in method**, enable **Anonymous** sign-in.
3. Under **Authentication > Settings > Authorized domains**, add your deployment hostname and `localhost` for local development if needed.
4. Copy the public web app's `apiKey`, `authDomain`, `projectId`, and `appId` into `assets/js/firebase-config.js`. This browser configuration is not a service-account credential. Never add private keys or Admin SDK credentials to the site.
5. Install Node.js 22 or 24 LTS and Java 21+ (Java is needed only for the Firestore emulator), then run:

   ```sh
   npm ci
   npx firebase login
   npx firebase deploy --only firestore:rules --project YOUR_PROJECT_ID
   npm run build
   npm run serve
   ```

6. Open `http://localhost:8080`. Create a decision and confirm **All changes synced with Firebase**, then inspect `users/{anonymous-uid}/history/{record-id}` in Firestore.

The supplied rules restrict reads and writes to the authenticated user's collection and validate record shape/identity. Do not replace them with public read/write rules. No Firebase project is provisioned automatically. Until configuration is supplied, the app explicitly reports that cloud storage is not configured; local IndexedDB CRUD still works.

The SDK is bundled locally with esbuild, so offline startup never depends on a Firebase CDN. Rebuild and commit `storage.bundle.js` after changing its source modules or Firebase dependencies. After changing deployed scripts or Firebase configuration, bump the matching cache version in **both** `sw.js` and `assets/js/app.js`; the service worker deliberately serves a versioned offline app shell. Configuration is read at runtime and does not itself require rebundling.

## Online and offline CRUD

| Action | How |
|---|---|
| Create | On **Ask**, enter a question and select **Consult the void**. Its generated answer becomes a saved decision. |
| Read | Open **Log** and select a decision to see its answer and commentary. |
| Update | In Log, select **Edit decision**, change the question, answer, or commentary, and select **Save changes**. Cancel leaves it unchanged. |
| Delete | In Log, select **Delete decision** and confirm. |
| Clear | In **Controls**, select **Clear history** and confirm to delete all currently known decisions. Settings are retained. |

These actions work both online and offline. A successful local-save message means an IndexedDB transaction committed, **not** that Firebase has acknowledged it. **Controls** shows routine storage status, including pending changes, offline mode, syncing, and completed sync. Other pages show the storage notice only for errors; it disappears when the error clears. The existing connection indicator remains visible. **Retry sync** retries cloud operations. Questions and answers must be nonempty; editable text is limited to 10,000 characters per field.

On the first run, the five original examples become ordinary editable records. Existing `void-history-entries` localStorage records migrate once, retaining their IDs; a previous clear-history marker prevents examples from reappearing. Migration and its completion marker commit together. Malformed legacy data is reported without deleting it. Legacy localStorage values remain untouched as migration input/backup but are no longer used for ongoing CRUD.

## Storage and synchronization

IndexedDB database `the-void-history` contains `records`, `outbox`, and migration `meta` stores. Each create/edit/delete atomically writes the local record and its latest pending operation. Data and pending operations survive reloads and normal browser restarts with the same profile. Browser storage eviction, private-browsing limits, or manually clearing site data can still remove them.

Each new decision receives one `crypto.randomUUID()` client ID; seeded examples have fixed `void-sample-*` IDs. The exact same ID is used as the IndexedDB key and Firestore document ID. Retries overwrite that document instead of adding another, preventing duplicate records. The displayed sequence number is a label, not a unique identifier.

While online, the app uploads the durable queue, then reads Firestore and merges remote records into IndexedDB. Pending local edits take precedence over a remote snapshot. Each pending operation also has a revision: an upload acknowledgement removes only the revision it actually uploaded, so edits or deletions made during a request remain queued. Web Locks serialize cloud synchronization across tabs; IndexedDB transactions and BroadcastChannel keep local records and open views consistent.

Sync runs after startup, local changes, reconnect, returning to a visible tab, and manual retry. Transient failures retry with exponential delay capped at 60 seconds while the page is open. Firebase requests use authenticated Firestore REST calls with a 10-second network timeout; the Firebase SDK supplies persisted anonymous authentication and token refresh. There is no second hidden Firestore offline queue. Failed uploads remain in IndexedDB, and website connectivity is not treated as proof Firebase is reachable.

The last mutation accepted by Firebase wins when changes compete. Deletes are hidden records with `deleted: true`, uploaded to the same document ID; retaining these markers prevents a stale remote read from restoring deleted records. Clear history queues these markers for every locally known record. Physical document deletion is disallowed by the rules.

Synchronization requires an open app and a working Firebase connection; it is not promised while the app is closed. Work queued before the first anonymous sign-in uploads after the browser first authenticates online. Each browser identity has private cloud history, with **no shared account or cross-device login**. Clearing the Firebase authentication identity can permanently lose access to that identity's cloud history; local data is not an account backup.

The service worker caches all essential pages and locally bundled storage scripts, but bypasses cross-origin Firebase requests. **Offline readiness** describes app-shell caching only, independently of cloud sync success. Once it says **Saved for offline use**, cached pages can open offline.

## Testing

```sh
npm run build
npm test
npx playwright install chromium firefox webkit
npm run test:emulators
```

The last command starts local Auth/Firestore emulators for the `demo-the-void` project and runs browser tests; it does not use a production Firebase project. Emulator ports are Auth **9099**, Firestore **8085**, and the static test server **8080**.

For manual emulator use:

```sh
npx firebase emulators:start --project demo-the-void --only auth,firestore
# In another terminal:
npm run serve
```

Open `http://127.0.0.1:8080/index.html?firebase-emulator=1`. Emulator mode is permitted only on localhost/127.0.0.1 and stays enabled for that tab's session as you navigate; use `?firebase-emulator=0` to disable it.

Storage tests cover CRUD, migration/cleared history, competing initializers, durable deletions, stable IDs, repeated sync, in-flight edits/deletes, remote-read races, validation, and failed-upload retry. Browser tests exercise real emulator-backed CRUD, offline reloads, reconnect, cloud document IDs and deletion markers, missing configuration, clear history, cross-tab updates, transport failures, browser-profile restarts, and a mobile viewport. Configured engines are Chromium, Firefox, and WebKit, plus mobile Chromium emulation.

Verified locally: storage tests, emulator-backed access-rule checks, and browser scenarios in Chromium, WebKit, and mobile Chromium emulation. Firefox could not launch in this environment (`Could not find profile folder`), so its coverage remains unverified. To run the available engines separately:

```sh
npx firebase emulators:exec --project demo-the-void --only auth,firestore "node --test tests/firebase.test.js && npx playwright test --project=chromium --project=webkit --project=mobile-chromium"
```

Before submitting or deploying, repeat online/offline create/edit/delete and reconnect against your **configured live project**, verify document IDs in the Firebase Console, and check the layout on physical Android/iOS devices. Desktop browser engines and viewport emulation do not establish physical-device compatibility or microphone/motion behavior.
