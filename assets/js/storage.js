import { initializeApp } from 'firebase/app';
import {
  getAuth, setPersistence, indexedDBLocalPersistence, signInAnonymously,
  connectAuthEmulator,
} from 'firebase/auth';
import { HistoryStore } from './history-store.js';
import { historySeeds } from './history-seeds.js';

let syncTimer;
let running;
let rerun = false;
let retryDelay = 1000;
let remotePromise;
let initializationError;
let auth;
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('void-history') : null;
const emit = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));
let latestStatus = { message: 'Opening history storage...', error: false };
const status = (message, error = false) => {
  latestStatus = { message, error };
  emit('voidsyncstatus', latestStatus);
};
const store = new HistoryStore({
  notify(type, message) {
    if (type === 'error') status(message, true);
    else emit('voidhistorychange');
  },
});
const config = window.VOID_FIREBASE_CONFIG || {};
const localHost = ['localhost', '127.0.0.1'].includes(location.hostname);
const emulatorOption = new URLSearchParams(location.search).get('firebase-emulator');
if (localHost && emulatorOption !== null) sessionStorage.setItem('void-emulator', emulatorOption);
const emulator = localHost && sessionStorage.getItem('void-emulator') === '1';
const configured = emulator || ['apiKey', 'projectId', 'appId'].every((key) => config[key]);

const ready = store.open(localStorage, historySeeds).catch((error) => {
  initializationError = error;
  console.error('History initialization failed:', error);
  status(`History unavailable: ${error.message} Reload after enabling storage or repairing existing data.`, true);
});

const checkReady = async () => {
  await ready;
  if (initializationError) throw initializationError;
};

const makeRemote = async () => {
  if (!auth) {
    const app = initializeApp(emulator ? {
      apiKey: 'demo-key', projectId: 'demo-the-void', appId: 'demo-app',
    } : config);
    auth = getAuth(app);
    if (emulator) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  await setPersistence(auth, indexedDBLocalPersistence);
  await auth.authStateReady();
  const user = auth.currentUser || (await signInAnonymously(auth)).user;
  const origin = emulator ? 'http://127.0.0.1:8085' : 'https://firestore.googleapis.com';
  const base = `${origin}/v1/projects/${auth.app.options.projectId}/databases/(default)/documents/users/${user.uid}/history`;

  const request = async (url, options) => {
    const token = await user.getIdToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      // REST requests have a bounded lifetime and never rely on a second, hidden offline write queue.
      const response = await fetch(url, {
        ...options, signal: controller.signal, cache: 'no-store',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error?.message || `Firebase returned ${response.status}.`);
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    async put(record) {
      const fields = Object.fromEntries(Object.entries(record).map(([key, value]) => [
        key, typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value },
      ]));
      await request(`${base}/${encodeURIComponent(record.id)}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
    },
    async list() {
      const records = [];
      let pageToken = '';
      do {
        const page = await request(`${base}?pageSize=300&pageToken=${encodeURIComponent(pageToken)}`);
        for (const document of page.documents || []) {
          records.push(Object.fromEntries(Object.entries(document.fields).map(([key, value]) => [
            key, value.stringValue ?? value.booleanValue,
          ])));
        }
        pageToken = page.nextPageToken || '';
      } while (pageToken);
      return records;
    },
  };
};

const offlineMessage = () => `Offline. History is saved in IndexedDB. ${store.pendingCount} change(s) waiting to sync.`;
const sync = async () => {
  await ready;
  if (initializationError) return;
  if (!navigator.onLine) { status(offlineMessage()); return; }
  if (!configured) {
    status('Cloud storage is not configured. History is saved locally; add Firebase configuration to enable sync.', true);
    return;
  }
  if (running) { rerun = true; return running; }
  clearTimeout(syncTimer);
  running = (async () => {
    try {
      // Web Locks serialize cloud uploads and refreshes across same-origin tabs.
      // All supported target browsers implement this; fail explicitly elsewhere.
      if (!navigator.locks) throw new Error('This browser needs Web Locks support for safe synchronization.');
      await navigator.locks.request('void-history-sync', async () => {
        do {
          rerun = false;
          status('Synchronizing history with Firebase...');
          remotePromise ||= makeRemote().catch((error) => { remotePromise = null; throw error; });
          const remote = await remotePromise;
          await store.synchronize(remote, () => navigator.onLine);
          await store.refresh();
        } while (navigator.onLine && (rerun || store.pendingCount));
      });
      retryDelay = 1000;
      channel?.postMessage('refresh');
      status(navigator.onLine ? 'All changes synced with Firebase.' : offlineMessage());
    } catch (error) {
      console.error('History synchronization failed:', error);
      try {
        await store.refresh();
      } catch (storageError) {
        console.error('History refresh failed:', storageError);
        status(`History storage could not be read: ${storageError.message} Close other tabs and reload; check browser storage permissions.`, true);
        return;
      }
      status(navigator.onLine
        ? `Sync failed: ${error.message} Local changes are safe. Retry sync after checking Firebase setup or connectivity.`
        : offlineMessage(), navigator.onLine);
      if (navigator.onLine) {
        syncTimer = setTimeout(sync, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 60000);
      }
    } finally {
      running = null;
    }
  })();
  return running;
};

const mutate = (method) => async (...args) => {
  await checkReady();
  const result = await store[method](...args);
  channel?.postMessage('refresh');
  status(navigator.onLine ? 'Saved in IndexedDB. Waiting for Firebase sync.' : offlineMessage());
  void sync();
  return result;
};

window.VoidHistory = {
  ready, list: () => initializationError ? null : store.list(),
  get status() { return latestStatus; },
  create: mutate('create'), update: mutate('update'), remove: mutate('remove'), clear: mutate('clear'),
  sync,
};
channel?.addEventListener('message', async () => {
  try { await checkReady(); await store.refresh(); } catch (error) { status(error.message, true); }
});
window.addEventListener('online', sync);
window.addEventListener('offline', () => status(offlineMessage()));
window.addEventListener('voidconnectionchange', (event) => {
  if (event.detail.state === 'Online') void sync();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void sync();
});
// Let app.js attach its accessible status region before initialization messages.
setTimeout(sync, 0);
