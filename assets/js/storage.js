import { initializeApp } from 'firebase/app';
import {
  getAuth, setPersistence, indexedDBLocalPersistence, onAuthStateChanged, connectAuthEmulator,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail,
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut,
} from 'firebase/auth';
import { HistoryStore } from './history-store.js';
import { historySeeds } from './history-seeds.js';

const LEGACY_DATABASE = 'the-void-history';
const emit = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));
let latestStatus = { message: 'Opening history storage...', error: false };
const status = (message, error = false) => {
  latestStatus = { message, error };
  emit('voidsyncstatus', latestStatus);
};
const config = window.VOID_FIREBASE_CONFIG || {};
const localHost = ['localhost', '127.0.0.1'].includes(location.hostname);
const emulatorOption = new URLSearchParams(location.search).get('firebase-emulator');
if (localHost && emulatorOption !== null) sessionStorage.setItem('void-emulator', emulatorOption);
const emulator = localHost && sessionStorage.getItem('void-emulator') === '1';
const configured = emulator || ['apiKey', 'projectId', 'appId'].every((key) => config[key]);

let auth = null;
if (configured) {
  const app = initializeApp(emulator ? {
    apiKey: 'demo-key', projectId: 'demo-the-void', appId: 'demo-app',
  } : config);
  auth = getAuth(app);
  if (emulator) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}

// One session per signed-in user. Its store, channel and lock names include the uid, so
// one user's records, pending changes and sync work never reach another user's session.
// Without Firebase configuration, a single local-only session keeps the app usable.
let session = null;
let currentUser = null;
const report = (owner, message, error = false) => {
  if (owner === session) status(message, error);
};

const makeRemote = (user) => {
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

const openSession = async (user) => {
  const suffix = user ? `-${user.uid}` : '';
  const owner = {
    user, error: null, remote: null, running: null, rerun: false, retryDelay: 1000, syncTimer: null,
    lockName: `void-history-sync${suffix}`,
    channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel(`void-history${suffix}`) : null,
  };
  owner.store = new HistoryStore({
    name: `${LEGACY_DATABASE}${suffix}`,
    notify(type, message) {
      if (owner !== session) return;
      if (type === 'error') status(message, true);
      else emit('voidhistorychange');
    },
  });
  owner.channel?.addEventListener('message', async () => {
    if (owner !== session || owner.error) return;
    try { await owner.store.refresh(); } catch (error) { report(owner, error.message, true); }
  });
  session = owner;
  try {
    // Signed-in users start from their own cloud records; seeds and legacy data are local-only.
    await (user ? owner.store.open(null, []) : owner.store.open(localStorage, historySeeds));
  } catch (error) {
    owner.error = error;
    console.error('History initialization failed:', error);
    report(owner, `History unavailable: ${error.message} Reload after enabling storage or repairing existing data.`, true);
  }
  return owner;
};

const closeSession = () => {
  const owner = session;
  if (!owner) return;
  session = null;
  clearTimeout(owner.syncTimer);
  owner.channel?.close();
  owner.store.close();
  emit('voidhistorychange');
};

// Data saved before accounts existed has no owner, so it is discarded on the first real sign-in.
const discardLegacyHistory = () => {
  try {
    if (localStorage.getItem('void-legacy-history-discarded')) return;
    indexedDB?.deleteDatabase(LEGACY_DATABASE);
    localStorage.removeItem('void-history-entries');
    localStorage.removeItem('void-history-cleared');
    localStorage.setItem('void-legacy-history-discarded', 'true');
  } catch (error) {
    console.error('Legacy history cleanup failed:', error);
  }
};

const publicUser = (user) => (user ? {
  uid: user.uid, email: user.email || '', displayName: user.displayName || '',
} : null);

let userChange = Promise.resolve();
let authKnown = false;
const changeUser = (user) => {
  userChange = userChange.then(async () => {
    if (authKnown && (user?.uid ?? null) === (currentUser?.uid ?? null)) {
      currentUser = user;
      return;
    }
    authKnown = true;
    closeSession();
    currentUser = user;
    // Pages restored from the back/forward cache and other tabs compare this to their rendered owner.
    try { localStorage.setItem('void-auth-uid', user?.uid ?? ''); } catch { /* Storage may be blocked. */ }
    if (user) {
      discardLegacyHistory();
      await openSession(user);
    } else {
      status('Signed out. Sign in to see and sync your decisions.');
    }
    emit('voidauthchange', { user: publicUser(user) });
    if (user) void sync();
  });
  return userChange;
};

const ready = (async () => {
  if (!auth) {
    await openSession(null);
    return;
  }
  try {
    await setPersistence(auth, indexedDBLocalPersistence);
  } catch (error) {
    console.error('Persistent sign-in is unavailable:', error);
  }
  await auth.authStateReady();
  await changeUser(auth.currentUser);
  onAuthStateChanged(auth, (user) => { void changeUser(user); });
})();

const offlineMessage = (owner) => `Offline. History is saved in IndexedDB. ${owner.store.pendingCount} change(s) waiting to sync.`;
const sync = async () => {
  await ready;
  const owner = session;
  if (!owner || owner.error) return;
  if (!navigator.onLine) { report(owner, offlineMessage(owner)); return; }
  if (!configured) {
    report(owner, 'Cloud storage is not configured. History is saved locally; add Firebase configuration to enable sync.', true);
    return;
  }
  if (owner.running) { owner.rerun = true; return owner.running; }
  clearTimeout(owner.syncTimer);
  const active = () => navigator.onLine && owner === session;
  owner.running = (async () => {
    try {
      // Web Locks serialize cloud uploads and refreshes across same-origin tabs.
      // All supported target browsers implement this; fail explicitly elsewhere.
      if (!navigator.locks) throw new Error('This browser needs Web Locks support for safe synchronization.');
      await navigator.locks.request(owner.lockName, async () => {
        do {
          owner.rerun = false;
          report(owner, 'Synchronizing history with Firebase...');
          owner.remote ||= makeRemote(owner.user);
          await owner.store.synchronize(owner.remote, active);
          if (owner !== session) return;
          await owner.store.refresh();
        } while (active() && (owner.rerun || owner.store.pendingCount));
      });
      if (owner !== session) return;
      owner.retryDelay = 1000;
      owner.channel?.postMessage('refresh');
      report(owner, navigator.onLine ? 'All changes synced with Firebase.' : offlineMessage(owner));
    } catch (error) {
      if (owner !== session) return;
      console.error('History synchronization failed:', error);
      try {
        await owner.store.refresh();
      } catch (storageError) {
        console.error('History refresh failed:', storageError);
        report(owner, `History storage could not be read: ${storageError.message} Close other tabs and reload; check browser storage permissions.`, true);
        return;
      }
      report(owner, navigator.onLine
        ? `Sync failed: ${error.message} Local changes are safe. Retry sync after checking Firebase setup or connectivity.`
        : offlineMessage(owner), navigator.onLine);
      if (navigator.onLine) {
        owner.syncTimer = setTimeout(sync, owner.retryDelay);
        owner.retryDelay = Math.min(owner.retryDelay * 2, 60000);
      }
    } finally {
      owner.running = null;
    }
  })();
  return owner.running;
};

const mutate = (method) => async (...args) => {
  await ready;
  const owner = session;
  if (!owner) throw new Error('Sign in to save decisions.');
  if (owner.error) throw owner.error;
  const result = await owner.store[method](...args);
  owner.channel?.postMessage('refresh');
  report(owner, navigator.onLine ? 'Saved in IndexedDB. Waiting for Firebase sync.' : offlineMessage(owner));
  void sync();
  return result;
};

const requireAuth = () => {
  if (!auth) throw new Error('Sign-in is not configured.');
  return auth;
};
const googleProvider = () => {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
};

window.VoidHistory = {
  ready,
  authRequired: configured,
  get user() { return publicUser(currentUser); },
  get pendingCount() { return session?.store.pendingCount ?? 0; },
  list: () => {
    if (!session) return [];
    return session.error ? null : session.store.list();
  },
  get status() { return latestStatus; },
  create: mutate('create'), update: mutate('update'), remove: mutate('remove'), clear: mutate('clear'),
  sync,
  async signIn(email, password) {
    await signInWithEmailAndPassword(requireAuth(), email, password);
    await changeUser(auth.currentUser);
  },
  async createAccount(email, password) {
    await createUserWithEmailAndPassword(requireAuth(), email, password);
    await changeUser(auth.currentUser);
  },
  async signInWithGoogle() {
    try {
      await signInWithPopup(requireAuth(), googleProvider());
    } catch (error) {
      // Some installed or mobile browsers block popups; a full-page redirect still works there.
      if (!['auth/popup-blocked', 'auth/operation-not-supported-in-environment'].includes(error.code)) throw error;
      await signInWithRedirect(auth, googleProvider());
      return 'redirect';
    }
    await changeUser(auth.currentUser);
    return 'signed-in';
  },
  async completeRedirect() {
    if (!auth) return null;
    const result = await getRedirectResult(auth);
    if (result) await changeUser(auth.currentUser);
    return result;
  },
  resetPassword: (email) => sendPasswordResetEmail(requireAuth(), email),
  async signOut() {
    await signOut(requireAuth());
    await changeUser(null);
  },
};
window.addEventListener('online', sync);
window.addEventListener('offline', () => { if (session) report(session, offlineMessage(session)); });
window.addEventListener('voidconnectionchange', (event) => {
  if (event.detail.state === 'Online') void sync();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void sync();
});
// Let app.js attach its accessible status region before initialization messages.
setTimeout(sync, 0);
