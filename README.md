# The Void

A moody decision-making PWA. Ask a question, get an answer, and keep a private history of your decisions — online or offline.

## Features

- **Accounts** — email/password or Google sign-in with Firebase Authentication; email accounts can connect Google in Settings
- **Private cloud history** — saved in Firestore; Security Rules let each user access only their own records
- **Offline CRUD** — create, edit, and delete decisions offline in IndexedDB; changes sync when you reconnect, without duplicates
- **Sync status** — each decision shows *Waiting to sync*, *Not synced*, or *Synced*
- **Installable** — web app manifest, app icons, and an install prompt after your first decision
- **Works offline** — the service worker caches the app shell and asks before updating
- **Voice and motion** — dictate questions, hear answers read aloud, or shake your phone for a decision
- **Themes** — Dark (default), Light, or Match system
- **Accessible and responsive** — WCAG 2.2 AA, from 320px phones to desktop

## Screenshots

Desktop (1440px wide) and mobile (Pixel 7) views of each screen. Images are in [`screenshots/`](screenshots/).

| Screen | Desktop | Mobile |
| --- | --- | --- |
| Ask | <img src="screenshots/desktop-ask.png" alt="Ask screen on desktop" width="480"> | <img src="screenshots/mobile-ask.png" alt="Ask screen on mobile" width="200"> |
| Answer | <img src="screenshots/desktop-answer.png" alt="Answer screen on desktop" width="480"> | <img src="screenshots/mobile-answer.png" alt="Answer screen on mobile" width="200"> |
| History | <img src="screenshots/desktop-history.png" alt="History screen on desktop" width="480"> | <img src="screenshots/mobile-history.png" alt="History screen on mobile" width="200"> |
| Control Panel | <img src="screenshots/desktop-control-panel.png" alt="Control Panel on desktop" width="480"> | <img src="screenshots/mobile-control-panel.png" alt="Control Panel on mobile" width="200"> |
| About | <img src="screenshots/desktop-about.png" alt="About screen on desktop" width="480"> | <img src="screenshots/mobile-about.png" alt="About screen on mobile" width="200"> |
| Sign in | <img src="screenshots/desktop-sign-in.png" alt="Sign-in screen on desktop" width="480"> | <img src="screenshots/mobile-sign-in.png" alt="Sign-in screen on mobile" width="200"> |
| Create account | <img src="screenshots/desktop-create-account.png" alt="Create account screen on desktop" width="480"> | <img src="screenshots/mobile-create-account.png" alt="Create account screen on mobile" width="200"> |
| Offline | <img src="screenshots/desktop-offline.png" alt="Offline page on desktop" width="480"> | <img src="screenshots/mobile-offline.png" alt="Offline page on mobile" width="200"> |

## Setup

Requires Node.js 22+ and Java 21+ (Java only for the Firebase emulators).

1. In the [Firebase Console](https://console.firebase.google.com/), create a project with a **Web app** and a **Cloud Firestore** database.
2. Under **Authentication > Sign-in method**, enable **Email/Password** and **Google**.
3. Under **Authentication > Settings > Authorized domains**, add your deployment domain.
4. Copy your web app's `apiKey`, `authDomain`, `projectId`, and `appId` into `assets/js/firebase-config.js`.
5. Install dependencies and deploy the Security Rules:

   ```sh
   npm ci
   npx firebase login
   npx firebase deploy --only firestore:rules --project YOUR_PROJECT_ID
   ```

## Run

```sh
npm run build   # bundles the Firebase SDK into assets/js/storage.bundle.js
npm run serve   # http://localhost:8080
```

Use `localhost` or HTTPS, since service workers don't run on `file://`. After changing any cached file, bump the cache version in both `sw.js` and `assets/js/app.js`.

## Test

```sh
npm test                                 # storage unit tests
npx playwright install chromium webkit
npm run test:emulators                   # Firestore rules + browser tests on local emulators
```

The emulator tests use the `demo-the-void` project, never a live one.
