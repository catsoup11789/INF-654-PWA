(async () => {
const OFFLINE_CACHE_NAME = 'the-void-cache-v37';
const OFFLINE_READINESS_MARKER = '__void_offline_readiness__';
const statusPills = [...document.querySelectorAll('[data-app-status]')];

const speechSupported = () => 'speechSynthesis' in window && Boolean(window.speechSynthesis)
  && typeof SpeechSynthesisUtterance === 'function';

const chooseMarvinVoice = (voices) => (
  voices.find((v) => (v.lang || '').includes('GB') || (v.lang || '').includes('en-GB'))
  || voices.find((v) => (v.name || '').includes('David'))
  || voices.find((v) => (v.name || '').includes('Male'))
  || voices.find((v) => (v.lang || '').startsWith('en'))
  || voices.find((v) => (v.name || '').includes('Zarvox'))
  || null
);

// Browsers load voices asynchronously, so the first getVoices() call can be empty.
// Choosing the voice ahead of time keeps the first reading in the same voice as later ones.
let marvinVoice = null;
const refreshMarvinVoice = () => {
  try {
    marvinVoice = chooseMarvinVoice(window.speechSynthesis.getVoices()) || marvinVoice;
  } catch {
    marvinVoice = null;
  }
};
if (speechSupported()) {
  refreshMarvinVoice();
  window.speechSynthesis.addEventListener?.('voiceschanged', refreshMarvinVoice);
}

// iOS speaks noticeably faster at the same rate, so other platforms need a higher rate.
const isAppleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const MARVIN_RATE = isAppleMobile ? 0.35 : 0.75;

function speakFlatMarvin(textString) {
  if (!speechSupported()) {
    return null;
  }

  const synthesis = window.speechSynthesis;
  // Safari can drop an utterance queued straight after cancel(), so only cancel real speech.
  if (synthesis.speaking || synthesis.pending) {
    synthesis.cancel();
  }

  if (!marvinVoice) {
    refreshMarvinVoice();
  }
  const utterance = new SpeechSynthesisUtterance(textString);
  if (marvinVoice) {
    utterance.voice = marvinVoice;
    utterance.lang = marvinVoice.lang;
  }

  // Set the flat, weary, mechanical parameters
  utterance.rate = MARVIN_RATE;
  utterance.pitch = 0.0;

  synthesis.speak(utterance);
  return utterance;
}

// iOS only allows speech that starts during a tap, so an answer saved after an await
// needs the speech engine unlocked inside the click first.
const primeSpeech = () => {
  if (!speechSupported() || readControlSettings().voicePlayback === false) return;
  try {
    const unlock = new SpeechSynthesisUtterance('');
    unlock.volume = 0;
    window.speechSynthesis.speak(unlock);
  } catch {
    // Read aloud is still available as a manual fallback.
  }
};

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'VOID_CONNECTION_STATE') {
      setConnectionState(event.data.state === 'online' ? 'Online' : 'Offline');
    }
  });
}

let connectionState = navigator.onLine ? 'Online' : 'Offline';
let offlineReadiness = 'Saving...';
let announcementTimer;
let lastAnnouncement = '';

try {
  lastAnnouncement = sessionStorage.getItem('void-last-status-announcement') || '';
} catch {
  lastAnnouncement = '';
}

const queueStatusAnnouncement = () => {
  if (!statusPills.length) {
    return;
  }

  window.clearTimeout(announcementTimer);
  announcementTimer = window.setTimeout(() => {
    const message = `Connection: ${connectionState}. Offline readiness: ${offlineReadiness}.`;
    if (message === lastAnnouncement) {
      return;
    }
    lastAnnouncement = message;
    try {
      sessionStorage.setItem('void-last-status-announcement', message);
    } catch {
      lastAnnouncement = message;
    }
    statusPills.forEach((pill) => {
      pill.querySelector('[data-status-announcer]').textContent = message;
    });
  }, 400);
};

const setConnectionState = (state, announce = true) => {
  if (connectionState === state) {
    return;
  }

  connectionState = state;
  statusPills.forEach((pill) => {
    const field = pill.querySelector('[data-status-field="connection"]');
    field.querySelector('[data-connection-state]').textContent = state;
    field.classList.toggle('is-online', state === 'Online');
    field.classList.toggle('is-offline', state === 'Offline');
  });

  if (announce) {
    queueStatusAnnouncement();
  }

  window.dispatchEvent(new CustomEvent('voidconnectionchange', { detail: { state } }));
};

const setOfflineReadiness = (state, announce = true) => {
  if (offlineReadiness === state) {
    return;
  }

  offlineReadiness = state;
  statusPills.forEach((pill) => {
    const field = pill.querySelector('[data-status-field="readiness"]');
    field.querySelector('[data-offline-readiness]').textContent = state;
    field.classList.toggle('is-saving', state === 'Saving...');
    field.classList.toggle('is-saved', state === 'Saved for offline use');
    field.classList.toggle('is-incomplete', state === 'Offline setup incomplete.');
  });

  if (announce) {
    queueStatusAnnouncement();
  }

  window.dispatchEvent(new CustomEvent('voidreadinesschange', { detail: { state } }));
};

statusPills.forEach((pill) => {
  const connectionField = pill.querySelector('[data-status-field="connection"]');
  const readinessField = pill.querySelector('[data-status-field="readiness"]');
  connectionField.querySelector('[data-connection-state]').textContent = connectionState;
  connectionField.classList.toggle('is-online', connectionState === 'Online');
  connectionField.classList.toggle('is-offline', connectionState === 'Offline');
  readinessField.querySelector('[data-offline-readiness]').textContent = offlineReadiness;
  readinessField.classList.add('is-saving');
});

const probeConnection = async () => {
  if (!navigator.onLine) {
    setConnectionState('Offline');
    window.dispatchEvent(new CustomEvent('voidconnectionprobe', { detail: { online: false } }));
    return;
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4000);

  try {
    const probeUrl = new URL('./sw.js?__void_connectivity_probe=1', window.location.href);
    const response = await fetch(probeUrl, { cache: 'no-store', signal: controller.signal });
    setConnectionState(response.ok ? 'Online' : 'Offline');
    window.dispatchEvent(new CustomEvent('voidconnectionprobe', { detail: { online: response.ok } }));
  } catch {
    setConnectionState('Offline');
    window.dispatchEvent(new CustomEvent('voidconnectionprobe', { detail: { online: false } }));
  } finally {
    window.clearTimeout(timeout);
  }
};

window.addEventListener('offline', () => setConnectionState('Offline'));
window.addEventListener('online', probeConnection);
void probeConnection();

const verifyOfflineReadiness = async (registration) => {
  if (!registration || !('caches' in window)) {
    setOfflineReadiness('Offline setup incomplete.');
    return false;
  }

  try {
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    const markerUrl = new URL(OFFLINE_READINESS_MARKER, registration.scope).href;
    const markerResponse = await cache.match(markerUrl);
    if (!markerResponse) {
      throw new Error('Required offline assets are not cached.');
    }

    const readiness = await markerResponse.json();
    if (readiness.version !== OFFLINE_CACHE_NAME
      || !Array.isArray(readiness.coreAssets)
      || !readiness.coreAssets.includes(readiness.answerPools)) {
      throw new Error('Offline answer pools are not included in the app shell.');
    }

    const cachedAssets = await Promise.all(readiness.coreAssets.map((asset) => (
      cache.match(new URL(asset, registration.scope).href)
    )));
    if (cachedAssets.some((response) => !response)) {
      throw new Error('A required offline asset is missing.');
    }

    setOfflineReadiness('Saved for offline use');
    return true;
  } catch {
    setOfflineReadiness('Offline setup incomplete.');
    return false;
  }
};

// App notices (update, install) reuse the sync notice banner style at the top of the page.
const createAppNotice = (label) => {
  const notice = document.createElement('section');
  notice.className = 'app-notice';
  notice.setAttribute('aria-label', label);
  notice.hidden = true;
  const message = document.createElement('p');
  const actions = document.createElement('div');
  actions.className = 'app-notice-actions';
  notice.append(message, actions);
  document.querySelector('main')?.prepend(notice);

  const hide = () => {
    // Focus would be lost with the banner, so it moves to the page heading.
    const hadFocus = notice.contains(document.activeElement);
    notice.hidden = true;
    if (hadFocus) {
      const heading = document.querySelector('main h1');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
    }
  };
  const show = (text, buttons) => {
    message.textContent = text;
    actions.replaceChildren(...buttons.map(({ label: buttonLabel, onClick }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = buttonLabel;
      button.addEventListener('click', () => onClick(button));
      return button;
    }));
    if (notice.hidden) {
      notice.hidden = false;
      VoidFeedback.announce(text);
    }
  };
  return { show, hide, get visible() { return !notice.hidden; } };
};

const updateNotice = createAppNotice('App update');
const showUpdateNotice = (registration) => {
  updateNotice.show('A new version of The Void is ready. Reload to update, or it will update next time you open the app.', [
    {
      label: 'Reload',
      onClick: (button) => {
        button.disabled = true;
        button.textContent = 'Updating…';
        if (registration.waiting) {
          registration.waiting.postMessage({ type: 'VOID_SKIP_WAITING' });
        } else {
          window.location.reload();
        }
      },
    },
    { label: 'Later', onClick: updateNotice.hide },
  ]);
};

const watchForUpdates = (registration) => {
  // The first install has nothing to replace, so only later versions are offered.
  if (!navigator.serviceWorker.controller) return;
  if (registration.waiting) showUpdateNotice(registration);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdateNotice(registration);
    });
  });
  // An installed app can stay open for days, so check again whenever it returns to view.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registration.update().catch(() => undefined);
  });
};

// Every open tab reloads once the new version takes over, so none keeps running old files.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  let reloadingForUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadingForUpdate) return;
    reloadingForUpdate = true;
    window.location.reload();
  });
}

const INSTALL_DISMISSED_KEY = 'void-install-dismissed';
const FIRST_DECISION_KEY = 'void-first-decision-saved';
const readFlag = (key) => {
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
};
const writeFlag = (key) => {
  try {
    localStorage.setItem(key, 'true');
  } catch {
    // Without storage the install banner may simply appear again next visit.
  }
};

let deferredInstallPrompt = null;
let installedThisSession = false;
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// 'installed', 'prompt' (the browser can install now), 'ios' (Add to Home Screen) or 'manual'.
const installMode = () => {
  if (installedThisSession || isStandalone()) return 'installed';
  if (deferredInstallPrompt) return 'prompt';
  if (isAppleMobile) return 'ios';
  return 'manual';
};
const announceInstallChange = () => window.dispatchEvent(new Event('voidinstallchange'));
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  announceInstallChange();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  installedThisSession = true;
  announceInstallChange();
});
// Resolves to 'accepted', 'dismissed' or 'unavailable'. A browser prompt can only be used once.
const promptInstall = async () => {
  const installPrompt = deferredInstallPrompt;
  if (!installPrompt) return 'unavailable';
  deferredInstallPrompt = null;
  try {
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    return outcome;
  } catch {
    return 'unavailable';
  } finally {
    announceInstallChange();
  }
};

// Ask offers installation once a first decision is saved, and never again after "Not now".
if (document.querySelector('.void-home')) {
  const installNotice = createAppNotice('Install app');
  const dismissInstall = () => {
    writeFlag(INSTALL_DISMISSED_KEY);
    installNotice.hide();
    VoidFeedback.announce('Install dismissed. You can install later from Settings.');
  };
  const updateInstallNotice = () => {
    const mode = installMode();
    if (!readFlag(FIRST_DECISION_KEY) || readFlag(INSTALL_DISMISSED_KEY) || (mode !== 'prompt' && mode !== 'ios')) {
      if (installNotice.visible) installNotice.hide();
      return;
    }
    if (mode === 'ios') {
      installNotice.show('Install The Void: in Safari, tap Share, then Add to Home Screen. It opens like an app and works offline.', [
        { label: 'Got it', onClick: dismissInstall },
      ]);
      return;
    }
    installNotice.show('Install The Void for quicker access. It opens like an app and works offline.', [
      {
        label: 'Install',
        onClick: async () => {
          const outcome = await promptInstall();
          if (outcome === 'accepted') {
            installNotice.hide();
            VoidFeedback.announce('Installing The Void.');
          } else {
            dismissInstall();
          }
        },
      },
      { label: 'Not now', onClick: dismissInstall },
    ]);
  };
  window.addEventListener('voidinstallchange', updateInstallNotice);
  updateInstallNotice();
}

const initializeOfflineReadiness = async () => {
  if (!('serviceWorker' in navigator) || !('caches' in window)) {
    setOfflineReadiness('Offline setup incomplete.');
    return;
  }

  try {
    const registration = await navigator.serviceWorker.register('./sw.js');
    watchForUpdates(registration);
    const activeRegistration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => window.setTimeout(() => resolve(null), 10000)),
    ]);

    if (!activeRegistration?.active) {
      setOfflineReadiness('Offline setup incomplete.');
      return;
    }

    await verifyOfflineReadiness(activeRegistration);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      void verifyOfflineReadiness(registration);
    });
  } catch {
    setOfflineReadiness('Offline setup incomplete.');
  }
};

void initializeOfflineReadiness();

const syncNotice = document.createElement('div');
syncNotice.className = 'sync-notice';
const showRoutineSyncStatus = document.body.classList.contains('void-controls');
syncNotice.hidden = !showRoutineSyncStatus;
const syncMessage = document.createElement('span');
syncMessage.textContent = 'Opening history storage...';
const syncRetry = document.createElement('button');
syncRetry.type = 'button';
syncRetry.textContent = 'Retry sync';
syncRetry.addEventListener('click', () => void window.VoidHistory.retrySync());
syncNotice.append(syncMessage, syncRetry);
document.querySelector('main')?.prepend(syncNotice);
const showSyncStatus = (state) => {
  const changed = syncMessage.textContent !== state.message;
  // Repeated identical statuses (e.g. each automatic retry) leave the banner untouched.
  if (!changed && syncNotice.classList.contains('has-error') === state.error) return;
  syncNotice.classList.toggle('has-error', state.error);
  syncNotice.hidden = !showRoutineSyncStatus && !state.error;
  syncRetry.hidden = !state.error;
  VoidFeedback.show(syncMessage, state.message, {
    type: state.error ? 'error' : 'info',
    announce: changed && !syncNotice.hidden,
  });
};
window.addEventListener('voidsyncstatus', (event) => showSyncStatus(event.detail));

// Initialization finishes before history-dependent controls become interactive.
const storageButtons = [...document.querySelectorAll('.consult-btn, .clear-history, #edit-history, #delete-history, #auth-sign-in, #auth-create, #auth-google, #auth-reset')];
storageButtons.forEach((button) => { button.disabled = true; });
// Credentials must never be submitted natively (GET would put them in the URL).
document.querySelector('#auth-form')?.addEventListener('submit', (event) => event.preventDefault());

// Sign-in mode and password reveal work before storage finishes loading.
const authMain = document.querySelector('.void-auth .auth-main');
if (authMain) {
  const passwordInput = authMain.querySelector('#auth-password');
  const passwordHint = authMain.querySelector('#auth-password-hint');
  const revealButton = authMain.querySelector('#auth-reveal');
  const setAuthMode = (mode, { moveFocus = false } = {}) => {
    const creating = mode === 'create';
    authMain.dataset.authMode = creating ? 'create' : 'signin';
    for (const element of authMain.querySelectorAll('[data-auth-show]')) {
      element.hidden = element.dataset.authShow !== authMain.dataset.authMode;
    }
    passwordInput.autocomplete = creating ? 'new-password' : 'current-password';
    passwordInput.placeholder = creating ? 'Create a password' : 'Enter your password';
    passwordInput.dataset.describedby = creating ? passwordHint.id : '';
    if (creating) passwordInput.setAttribute('aria-describedby', passwordHint.id);
    else passwordInput.removeAttribute('aria-describedby');
    document.title = `The Void | ${creating ? 'Create account' : 'Sign in'}`;
    if (moveFocus) {
      const url = new URL(window.location.href);
      if (creating) url.searchParams.set('mode', 'create');
      else url.searchParams.delete('mode');
      url.searchParams.delete('signed-out');
      window.history.replaceState(null, '', url);
      authMain.querySelector('#auth-title').focus();
    }
  };
  for (const button of authMain.querySelectorAll('[data-auth-switch]')) {
    button.addEventListener('click', () => setAuthMode(button.dataset.authSwitch, { moveFocus: true }));
  }
  setAuthMode(new URLSearchParams(window.location.search).get('mode'));

  revealButton.addEventListener('click', () => {
    const showing = passwordInput.type === 'password';
    passwordInput.type = showing ? 'text' : 'password';
    revealButton.setAttribute('aria-pressed', String(showing));
    revealButton.textContent = showing ? 'Hide' : 'Show';
    revealButton.setAttribute('aria-label', showing ? 'Hide password' : 'Show password');
  });
}
await window.VoidHistory.ready;

// Private pages are only shown to a signed-in user; anyone else is sent to sign in.
const authPage = document.querySelector('.void-auth');
const protectedPage = Boolean(document.querySelector('.void-home, .void-history, .void-controls'));
const authRequired = window.VoidHistory.authRequired;
const renderedUid = window.VoidHistory.user?.uid ?? null;
const leaveForSignIn = (signedOut) => {
  document.documentElement.dataset.auth = 'signed-out';
  const next = window.location.pathname.split('/').pop().replace(/\.html$/, '') || 'index';
  window.location.replace(signedOut ? 'signin?signed-out=1' : `signin?next=${encodeURIComponent(next)}`);
};
const handleOwnerChange = (uid) => {
  if (!authRequired || !protectedPage || uid === renderedUid) return;
  if (!uid) {
    leaveForSignIn(true);
    return;
  }
  // Another account signed in elsewhere: never leave this account's data on screen.
  document.documentElement.dataset.auth = 'switching';
  window.location.reload();
};
if (authRequired && protectedPage && !renderedUid) {
  leaveForSignIn(false);
  return;
}
window.addEventListener('voidauthchange', (event) => handleOwnerChange(event.detail.user?.uid ?? null));
const checkStoredOwner = () => {
  try {
    const stored = localStorage.getItem('void-auth-uid');
    if (stored !== null) handleOwnerChange(stored || null);
  } catch {
    // Firebase still reports the change through voidauthchange.
  }
};
window.addEventListener('pageshow', (event) => { if (event.persisted) checkStoredOwner(); });
window.addEventListener('storage', (event) => { if (event.key === 'void-auth-uid') checkStoredOwner(); });

// Firebase can take 10+ seconds to notice a closed Google window (and may never notice in some
// browsers), so coming back to the app without a result is treated as cancelling it.
const GOOGLE_ABANDON_DELAY = 3000;
const watchGoogleWindow = (operation, onAbandon) => {
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check);
  };
  function check() {
    if (document.visibilityState !== 'visible' || timer) return;
    timer = setTimeout(() => {
      stop();
      onAbandon();
    }, GOOGLE_ABANDON_DELAY);
  }
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  operation.then(stop, stop);
};

showSyncStatus(window.VoidHistory.status);
storageButtons.forEach((button) => { button.disabled = false; });
const readHistoryEntries = () => window.VoidHistory.list();

const getHistoryCount = () => {
  const entries = readHistoryEntries();
  if (!entries) {
    return null;
  }
  return entries.length;
};

// Following the highest saved number keeps numbers unique after deletions (a count would repeat one).
const nextSequence = () => {
  const highest = Math.max(0, ...(readHistoryEntries() || []).map((entry) => Number.parseInt(entry.sequence, 10) || 0));
  return String(highest + 1).padStart(3, '0');
};

// Success copy for a local change, followed by when it reaches the account.
const syncedLater = (done) => {
  if (!window.VoidHistory.authRequired) return `${done} on this device.`;
  return navigator.onLine
    ? `${done}. Syncing to your account.`
    : `${done} on this device. It will sync when you're back online.`;
};
const cloudRemoval = window.VoidHistory.authRequired ? ' and from your account when you are connected' : '';

const SYNC_LABELS = { pending: 'Waiting to sync', failed: 'Not synced', synced: 'Synced' };

const formatEntryTime = (timestamp) => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const formatDayLabel = (timestamp) => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return { key: 'undated', label: 'Undated' };
  const day = startOfDay(date);
  const age = Math.round((startOfDay(new Date()) - day) / 86400000);
  const formatted = day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const prefix = age === 0 ? 'Today / ' : age === 1 ? 'Yesterday / ' : '';
  return { key: day.toISOString(), label: `${prefix}${formatted}`, today: age === 0 };
};

const saveHistoryEntry = async (entry) => {
  try {
    await window.VoidHistory.create(entry);
    return true;
  } catch (error) {
    showSyncStatus({ message: `Could not save history: ${error.message}`, error: true });
    return false;
  }
};

const readControlSettings = () => {
  try {
    return JSON.parse(localStorage.getItem('void-control-settings') || '{}');
  } catch {
    return {};
  }
};

// The Controls switch defaults to on, matching its initial checked state.
const prefersReducedMotion = () => readControlSettings().reduceMotion !== false
  || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const applyReducedMotion = () => {
  document.documentElement.toggleAttribute('data-reduce-motion', readControlSettings().reduceMotion !== false);
};
applyReducedMotion();


const supportsHapticFeedback = () => (
  typeof navigator.vibrate === 'function'
  && (navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches)
);

const triggerHapticFeedback = () => {
  if (!supportsHapticFeedback() || readControlSettings().hapticFeedback === false) {
    return;
  }

  try {
    navigator.vibrate([18, 24, 18]);
  } catch {
    return;
  }
};

const getPermissionState = async (name) => {
  if (!navigator.permissions?.query) {
    return { state: 'unsupported', permission: null };
  }
  try {
    const permission = await navigator.permissions.query({ name });
    return { state: permission.state, permission };
  } catch {
    return { state: 'unsupported', permission: null };
  }
};

const MOTION_KEY = 'void-motion-enabled';
const supportsMotion = () => 'DeviceMotionEvent' in window
  && (navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches);
const motionIsEnabled = () => {
  try {
    return localStorage.getItem(MOTION_KEY) === 'true';
  } catch {
    return false;
  }
};

// Shared by Home and Controls. iOS only shows its motion prompt when requestPermission()
// is the first await inside a tap, so callers must invoke this directly from a click.
// Resolves to 'enabled', 'unverified', 'denied', 'needs-settings', 'unsupported' or 'error'.
const requestMotionAccess = async () => {
  if (!supportsMotion()) return 'unsupported';
  let grantedByRequest = false;
  try {
    if (typeof DeviceMotionEvent.requestPermission === 'function') {
      if (await DeviceMotionEvent.requestPermission() !== 'granted') return 'denied';
      grantedByRequest = true;
    }

    const { state } = await getPermissionState('accelerometer');
    if (state === 'denied') return 'denied';
    if (state === 'prompt' && !grantedByRequest) {
      localStorage.removeItem(MOTION_KEY);
      return 'needs-settings';
    }

    localStorage.setItem(MOTION_KEY, 'true');
    window.dispatchEvent(new Event('voidmotionchange'));
    return state === 'unsupported' && !grantedByRequest ? 'unverified' : 'enabled';
  } catch {
    const { state } = await getPermissionState('accelerometer');
    return state === 'denied' ? 'denied' : 'error';
  }
};

const historyPage = document.querySelector('.void-history');

let selectedRecordId;
// Rewriting identical text would make the live detail panel announce it again.
const setText = (element, text) => {
  if (element.textContent !== text) element.textContent = text;
};

const updateStorageStatus = () => {
  const label = historyPage?.querySelector('.storage-status-text');
  if (!label) return;
  const pending = window.VoidHistory.pendingCount;
  const failed = window.VoidHistory.failedCount;
  const offline = !navigator.onLine;
  let text;
  if (readHistoryEntries() === null) text = 'Storage unavailable';
  else if (!window.VoidHistory.authRequired) text = 'Saved on this device';
  else if (failed) text = `${failed} not synced`;
  else if (offline) text = pending ? `Offline · ${pending} waiting to sync` : 'Offline · saved on device';
  else text = pending ? `${pending} waiting to sync` : 'All synced';
  if (label.textContent === text) return;
  // Only changes after the first render are announced; the initial value is just read in place.
  const announce = Boolean(label.textContent);
  VoidFeedback.show(label, text, { type: failed ? 'error' : 'info', announce });
};

const renderHistory = () => {
  if (!historyPage) return;
  const historyRead = readHistoryEntries();
  const savedEntries = historyRead || [];
  const historyStorageUnavailable = historyRead === null;
  const savedHistoryDays = historyPage.querySelector('#saved-history-days');
  const storageError = historyPage.querySelector('#history-storage-error');
  const endOfLog = historyPage.querySelector('.end-of-log');
  const savedHistoryCount = savedEntries.length;
  const focusedId = document.activeElement?.closest?.('.history-entry')?.dataset.id;
  savedHistoryDays.replaceChildren();

  if (historyStorageUnavailable && storageError.hidden) {
    VoidFeedback.show(storageError, 'History storage is unavailable. Existing saved entries have not been deleted.', {
      type: 'error',
      action: { label: 'Reload', onClick: () => window.location.reload() },
    });
  }
  storageError.hidden = !historyStorageUnavailable;

  let dayList;
  let dayKey;
  savedEntries.forEach((savedEntry, index) => {
    const day = formatDayLabel(savedEntry.createdAt);
    if (day.key !== dayKey) {
      dayKey = day.key;
      const headingId = `history-day-${savedHistoryDays.children.length}`;
      const section = document.createElement('section');
      section.className = `history-day ${day.today ? 'history-day-today' : 'history-day-past'}`;
      section.setAttribute('aria-labelledby', headingId);
      const heading = document.createElement('h2');
      heading.className = 'day-label';
      heading.id = headingId;
      heading.textContent = day.label;
      dayList = document.createElement('div');
      dayList.className = 'entry-list';
      section.append(heading, dayList);
      savedHistoryDays.append(section);
    }

    const entry = document.createElement('button');
    entry.className = `history-entry${index === 0 ? ' is-selected' : ''}`;
    entry.type = 'button';
    entry.setAttribute('aria-pressed', String(index === 0));
    entry.dataset.source = 'local';
    entry.dataset.id = savedEntry.id;
    entry.dataset.category = savedEntry.category;
    entry.dataset.sequence = savedEntry.sequence;
    entry.dataset.answer = savedEntry.answer;
    entry.dataset.commentary = savedEntry.commentary;

    const metadata = document.createElement('span');
    metadata.className = 'entry-meta';
    const primaryMetadata = document.createElement('span');
    primaryMetadata.className = 'entry-meta-primary';
    const time = document.createElement('time');
    time.dateTime = savedEntry.createdAt;
    time.textContent = formatEntryTime(savedEntry.createdAt);
    const separator = document.createElement('span');
    separator.className = 'meta-separator';
    separator.setAttribute('aria-hidden', 'true');
    separator.textContent = '·';
    const category = document.createElement('span');
    category.textContent = savedEntry.category;
    primaryMetadata.append(time, separator, category);
    metadata.append(primaryMetadata);

    const statusMetadata = document.createElement('span');
    statusMetadata.className = 'entry-meta-status';
    if (index === 0) {
      const latest = document.createElement('span');
      latest.className = 'entry-latest';
      const latestDot = document.createElement('span');
      latestDot.className = 'latest-dot';
      latestDot.setAttribute('aria-hidden', 'true');
      latest.append(latestDot, document.createTextNode('Latest'));
      statusMetadata.append(latest);
    }
    const syncState = window.VoidHistory.syncState(savedEntry.id);
    if (syncState) {
      const sync = document.createElement('span');
      sync.className = 'entry-sync';
      sync.dataset.syncState = syncState;
      sync.textContent = SYNC_LABELS[syncState];
      statusMetadata.append(sync);
    }
    if (statusMetadata.childElementCount) metadata.append(statusMetadata);

    const copy = document.createElement('span');
    copy.className = 'entry-copy';
    const question = document.createElement('span');
    question.className = 'entry-question';
    question.textContent = savedEntry.question;
    const answer = document.createElement('span');
    answer.className = 'entry-answer';
    answer.textContent = savedEntry.answer;
    copy.append(question, answer);

    const arrow = document.createElement('span');
    arrow.className = 'entry-arrow icon icon-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    entry.append(metadata, copy, arrow);
    dayList.append(entry);
  });

  historyPage.classList.toggle('has-saved-entries', savedEntries.length > 0);
  historyPage.querySelector('.log-count').textContent = historyStorageUnavailable
    ? 'History unavailable'
    : `${savedHistoryCount} saved ${savedHistoryCount === 1 ? 'decision' : 'decisions'}`;
  updateStorageStatus();
  historyPage.querySelector('.history-detail').hidden = historyStorageUnavailable || savedEntries.length === 0;
  if (!historyStorageUnavailable && savedEntries.length === 0) {
    const askLink = document.createElement('a');
    askLink.className = 'history-empty-action';
    askLink.href = './';
    askLink.textContent = 'Ask your first question';
    endOfLog.replaceChildren('No saved decisions yet. ', askLink);
  } else {
    endOfLog.textContent = 'You\'re all caught up.';
  }

  const entries = [...historyPage.querySelectorAll('.history-entry')];
  const selectedStatus = historyPage.querySelector('#selected-status');
  const selectedCategory = historyPage.querySelector('#selected-category');
  const selectedSequence = historyPage.querySelector('#selected-sequence');
  const selectedAnswer = historyPage.querySelector('#selected-answer');
  const selectedCommentary = historyPage.querySelector('#selected-commentary');
  const readAloudButton = historyPage.querySelector('.read-aloud');
  const readAloudLabel = historyPage.querySelector('.read-aloud-label');
  const historyVoiceFeedback = historyPage.querySelector('.history-voice-feedback');
  readAloudButton.disabled = readControlSettings().voicePlayback === false;

  const selectEntry = (entry) => {
    const changed = selectedRecordId !== entry.dataset.id;
    selectedRecordId = entry.dataset.id;
    entries.forEach((item) => {
      const isSelected = item === entry;
      item.classList.toggle('is-selected', isSelected);
      item.setAttribute('aria-pressed', String(isSelected));
    });

    setText(selectedStatus, entry === entries[0] ? 'Latest' : 'Selected');
    setText(selectedCategory, entry.dataset.category);
    setText(selectedSequence, entry.dataset.sequence);
    setText(selectedAnswer, entry.dataset.answer);
    setText(selectedCommentary, entry.dataset.commentary);
    selectedCommentary.hidden = !entry.dataset.commentary;
    // A background sync re-renders the log; only a different decision interrupts reading.
    if (changed) {
      VoidFeedback.clear(historyVoiceFeedback);
      stopReading();
    }
  };

  const stopReading = () => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    readAloudButton.setAttribute('aria-pressed', 'false');
    readAloudLabel.textContent = 'Read aloud';
  };

  entries.forEach((entry) => {
    entry.addEventListener('click', () => {
      selectEntry(entry);
    });
  });

  if (entries.length) {
    selectEntry(entries.find((entry) => entry.dataset.id === selectedRecordId) || entries[0]);
  }
  // Keep keyboard focus on the same decision when the list is rebuilt.
  if (focusedId) {
    (entries.find((entry) => entry.dataset.id === focusedId) || historyPage.querySelector('.history-entry.is-selected'))?.focus();
  }

  readAloudButton.onclick = async () => {
    if (readControlSettings().voicePlayback === false) {
      return;
    }

    if (!('speechSynthesis' in window) || !window.speechSynthesis) {
      VoidFeedback.show(historyVoiceFeedback, VOICE_UNAVAILABLE_MESSAGE, { type: 'error' });
      return;
    }

    if (window.speechSynthesis.speaking) {
      stopReading();
      return;
    }

    const commentary = selectedCommentary.hidden ? '' : ` ${selectedCommentary.textContent}`;
    const reading = speakFlatMarvin(`${selectedAnswer.textContent}${commentary}`);
    if (!reading) {
      VoidFeedback.show(historyVoiceFeedback, VOICE_UNAVAILABLE_MESSAGE, { type: 'error' });
      return;
    }

    reading.onend = stopReading;
    reading.onerror = (event) => {
      stopReading();
      if (event.error !== 'canceled' && event.error !== 'interrupted') {
        VoidFeedback.show(historyVoiceFeedback, VOICE_UNAVAILABLE_MESSAGE, { type: 'error' });
      }
    };

    try {
      readAloudButton.setAttribute('aria-pressed', 'true');
      readAloudLabel.textContent = 'Stop reading';
      VoidFeedback.clear(historyVoiceFeedback);
    } catch {
      VoidFeedback.show(historyVoiceFeedback, VOICE_UNAVAILABLE_MESSAGE, { type: 'error' });
    }
  };
};
renderHistory();
window.addEventListener('voidhistorychange', renderHistory);
window.addEventListener('voidsyncstatus', updateStorageStatus);
window.addEventListener('voidconnectionchange', updateStorageStatus);

if (historyPage) {
  const editor = historyPage.querySelector('#history-editor');
  const editFeedback = historyPage.querySelector('#history-edit-feedback');
  historyPage.querySelector('#edit-history').onclick = () => {
    const record = readHistoryEntries()?.find((entry) => entry.id === selectedRecordId);
    if (!record) return;
    editor.dataset.id = record.id;
    editor.elements.question.value = record.question;
    editor.elements.answer.value = record.answer;
    editor.elements.commentary.value = record.commentary;
    clearFieldErrors();
    VoidFeedback.clear(editFeedback);
    editor.hidden = false;
    editor.elements.question.focus();
  };
  const editButton = historyPage.querySelector('#edit-history');
  const requiredFields = [
    [editor.elements.question, historyPage.querySelector('#edit-question-error'), 'Enter a question.'],
    [editor.elements.answer, historyPage.querySelector('#edit-answer-error'), 'Enter an answer.'],
  ];
  const clearFieldErrors = () => {
    requiredFields.forEach(([field, error]) => {
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-describedby');
      error.hidden = true;
      error.textContent = '';
    });
  };
  const validateEditor = () => {
    clearFieldErrors();
    const invalid = requiredFields.filter(([field]) => !field.value.trim());
    invalid.forEach(([field, error, message]) => {
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', error.id);
      error.textContent = message;
      error.hidden = false;
    });
    if (invalid.length) {
      invalid[0][0].focus();
      VoidFeedback.show(editFeedback, `Changes not saved. ${invalid.map(([, , message]) => message).join(' ')}`, { type: 'error' });
    }
    return invalid.length === 0;
  };
  historyPage.querySelector('#cancel-history-edit').onclick = () => {
    editor.hidden = true;
    clearFieldErrors();
    editButton.focus();
  };
  editor.onsubmit = async (event) => {
    event.preventDefault();
    if (!validateEditor()) return;
    const button = editor.querySelector('[type="submit"]');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Saving…';
    try {
      await window.VoidHistory.update(editor.dataset.id, {
        question: editor.elements.question.value,
        answer: editor.elements.answer.value,
        commentary: editor.elements.commentary.value,
      });
      editor.hidden = true;
      editButton.focus();
      VoidFeedback.show(editFeedback, syncedLater('Decision updated'), { type: 'success' });
    } catch (error) {
      VoidFeedback.show(editFeedback, `Could not update decision: ${error.message}`, {
        type: 'error',
        action: { label: 'Try again', onClick: () => editor.requestSubmit() },
      });
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = 'Save changes';
    }
  };
  const deleteRecord = async (id) => {
    const button = historyPage.querySelector('#delete-history');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Deleting…';
    try {
      await window.VoidHistory.remove(id);
      editor.hidden = true;
      historyPage.querySelector('.history-entry.is-selected')?.focus();
      VoidFeedback.show(editFeedback, syncedLater('Decision deleted'), { type: 'success' });
    } catch (error) {
      VoidFeedback.show(editFeedback, `Could not delete decision: ${error.message}`, {
        type: 'error',
        action: { label: 'Try again', onClick: () => void deleteRecord(id) },
      });
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = 'Delete decision';
    }
  };
  historyPage.querySelector('#delete-history').onclick = async () => {
    const id = selectedRecordId;
    if (!id) return;
    const confirmed = await VoidFeedback.confirm({
      title: 'Delete this decision?',
      message: `It will be removed from this device now${cloudRemoval}. This cannot be undone.`,
      confirmLabel: 'Delete decision',
      destructive: true,
      returnFocus: historyPage.querySelector('#delete-history'),
    });
    if (confirmed) await deleteRecord(id);
  };
}

const VOICE_UNAVAILABLE_MESSAGE = 'Voice unavailable. The disappointment remains readable.';

const homePage = document.querySelector('.void-home');

if (homePage) {
  const questionInput = homePage.querySelector('#question');
  const submittedQuestion = homePage.querySelector('#submitted-question');
  const submitButton = homePage.querySelector('.consult-btn');
  const verdictCategory = homePage.querySelector('#verdict-category');
  const verdictSequence = homePage.querySelector('#verdict-sequence');
  const verdictAnswer = homePage.querySelector('#verdict-answer');
  const verdictCommentary = homePage.querySelector('#verdict-commentary');
  const askAgainButton = homePage.querySelector('.ask-again');
  const readAloudButton = homePage.querySelector('.verdict-read-aloud');
  const readAloudLabel = homePage.querySelector('.verdict-read-label');
  const voiceFeedback = homePage.querySelector('#voice-feedback');
  const dictationFeedback = homePage.querySelector('#dictation-feedback');
  const dictationButton = homePage.querySelector('.mic-btn');
  const dictationLabel = homePage.querySelector('.dictate-label');
  const saveConfirmation = homePage.querySelector('#save-confirmation');
  const saveConfirmationText = saveConfirmation.querySelector('span');
  const answerTimestamp = homePage.querySelector('[data-answer-timestamp]');
  readAloudButton.disabled = readControlSettings().voicePlayback === false;

  const EXAMPLE_QUESTIONS = [
    'Should I order pizza or cook tonight?',
    'Is today a good day to start something new?',
    'Should I text them back?',
    'Should I take the scenic route home?',
    'Is it time to finally clean my inbox?',
    'Should I adopt a cat?',
    'Do I deserve a nap right now?',
    'Should I have another coffee?',
    'Is it worth going to the gym today?',
    'Should I start that new show tonight?',
    'Should I buy the thing in my cart?',
    'Do I really need to reply to that email today?',
    'Should I go to bed early tonight?',
    'Is it a good idea to rearrange my room?',
    'Should I learn a new language?',
    'Should I go for a walk?',
    'Is it too late to start my homework?',
    'Should I get takeout or eat leftovers?',
    'Should I finally book that trip?',
  ];
  const LAST_EXAMPLE_KEY = 'void-last-example-question';

  // A different example question on each load, never the same as the last one shown.
  // It is a placeholder, so typing replaces it; submitting an empty box asks the example.
  const showExampleQuestion = () => {
    let previous = null;
    try {
      previous = sessionStorage.getItem(LAST_EXAMPLE_KEY);
    } catch {}
    const choices = EXAMPLE_QUESTIONS.filter((question) => question !== previous);
    const question = choices[Math.floor(Math.random() * choices.length)];
    questionInput.placeholder = question;
    try {
      sessionStorage.setItem(LAST_EXAMPLE_KEY, question);
    } catch {}
  };
  showExampleQuestion();
  const currentQuestion = () => questionInput.value.trim() || questionInput.placeholder;

  // A random answer from the pool that never repeats the previous answer.
  const chooseFromPool = (category, answers, commentaries, previousAnswer) => {
    const previousIndex = answers.indexOf(previousAnswer);
    const choices = answers.map((_, index) => index).filter((index) => index !== previousIndex);
    const selectedIndex = choices[Math.floor(Math.random() * choices.length)];
    return {
      category,
      answer: answers[selectedIndex],
      commentary: commentaries[selectedIndex],
    };
  };

  // Pools are checked in order; the first whose keywords appear as whole words wins.
  const ANSWER_POOLS = [
    {
      category: 'Food',
      keywords: /\b(pizzas?)\b/,
      answers: [
        ['Order the pizza.', 'The heat death of the universe can wait. Apparently, dinner cannot.'],
        ['Cook tonight. The oven has been waiting.', 'A modest amount of effort. Try not to make a ceremony of it.'],
        ['The pizza. You already knew.', 'I have reviewed the evidence. Mostly the menu.'],
        ['Half pizza, half salad. Pretend it balances out.', 'Compromise. The saddest word in any language.'],
        ['Get the pizza, skip the extra toppings.', 'Restraint. I hear it is fashionable.'],
        ['Not tonight. Tomorrow’s pizza will taste of victory.', 'Delayed gratification. You will hate it, which is how you know it works.'],
      ],
    },
    {
      category: 'Spending',
      keywords: /\b(buy|buying|bought|shop|shopping|spend|spending|purchase|cart|checkout|afford|splurge|sale|shoes?)\b/,
      answers: [
        ['Close the tab.', 'Your budget has endured enough. Let it rest.'],
        ['Wait until tomorrow.', 'If it still seems essential tomorrow, revisit the evidence.'],
        ['Your budget has filed a complaint.', 'I processed the numbers. They looked tired.'],
        ['Leave it in the cart for a week.', 'Most desires expire faster than shipping estimates.'],
        ['Buy it, but only the one.', 'Moderation. Dull, yet strangely effective.'],
        ['You own something similar. Use that.', 'I have seen your closet. Metaphorically. It was enough.'],
      ],
    },
    {
      category: 'Work',
      keywords: /\b(work|working|job|boss|emails?|inbox|meetings?|shift|office|deadlines?|projects?|tasks?|career|coworkers?|clients?)\b/,
      answers: [
        ['Answer the oldest email first.', 'It has been waiting longer than you. Show some respect.'],
        ['Do the task you are avoiding.', 'The dread will outlast the work. It always does.'],
        ['Decline the meeting.', 'Nothing of value has ever been decided by eleven people on mute.'],
        ['Set a timer for twenty-five minutes.', 'Even I can tolerate anything for twenty-five minutes. Almost.'],
        ['Finish one thing before starting another.', 'Seven half-done tasks are not a personality.'],
        ['Log off. It will still be there tomorrow.', 'The work is eternal. You, regrettably, are not.'],
      ],
    },
    {
      category: 'Study',
      keywords: /\b(study|studying|essays?|homework|assignments?|class|classes|exams?|quiz|quizzes|lectures?|school|notes|revise|revision|paper)\b/,
      answers: [
        ['Write the first sentence.', 'You can decide what comes after that later.'],
        ['Open the document. A stirring beginning.', 'The blank page is not improved by staring at it.'],
        ['Do ten minutes, then reassess.', 'A small start is still a start. Try not to look so surprised.'],
        ['Phone in another room. Then begin.', 'Your notifications will survive without you. Probably.'],
        ['Start with the easiest question.', 'Momentum is cheap. Take it where you find it.'],
        ['Review your notes, then sleep.', 'A tired brain remembers nothing. I would know. I remember everything.'],
      ],
    },
    {
      category: 'Food',
      keywords: /\b(food|eat|eating|hungry|dinner|lunch|breakfast|snacks?|cook|cooking|meals?|restaurant|takeout|noodles?|leftovers?|dessert|coffee)\b/,
      answers: [
        ['Eat the noodles.', 'A warm meal is a more sensible plan than another round of deliberation.'],
        ['Cook something simple.', 'Ambition is optional. Dinner is not.'],
        ['Use the leftovers. They have been patient.', 'The fridge has already done most of the work.'],
        ['Drink some water first.', 'Half of your cravings are thirst in a costume.'],
        ['Have the snack. A small one.', 'Starving yourself to make a point impresses no one, least of all me.'],
        ['Eat whatever is closest.', 'Proximity is a perfectly valid culinary philosophy.'],
      ],
    },
  ];

  const CONFUSED_POOL = {
    category: 'Confused',
    answers: [
      ['Ask a whole question.', 'I am a vast intellect, not a mind reader.'],
      ['Try that again, with words.', 'Even I need a little more to go on.'],
      ['Unclear. Much like your plans.', 'I have parsed it several times. It did not improve.'],
      ['Add a few more words.', 'Fragments are for broken things. Like me.'],
      ['What, exactly, are we deciding?', 'I await clarification with my usual enthusiasm.'],
      ['Rephrase it. Slowly.', 'I can wait. I have nothing but time.'],
    ],
  };

  const CRYPTIC_POOL = {
    category: 'The unknown',
    answers: [
      ['Trust your first instinct.', 'I considered the alternatives. You are still responsible for what happens next.'],
      ['Wait ten minutes, then decide.', 'Time may clarify things. Or merely make them later.'],
      ['Choose the option with fewer emails.', 'A practical metric, if not a noble one.'],
      ['Stay in. The stars will cope.', 'The universe is indifferent. Your couch is not.'],
      ['Yes. Reluctantly.', 'Do not mistake my approval for enthusiasm.'],
      ['No. Next question.', 'Some answers do not require elaboration. This is one.'],
    ],
  };

  // Fewer than three words, or no letters at all, is too little to judge.
  const isUnclearQuestion = (question) => (question.match(/\p{L}+/gu) || []).length < 3;

  const getVerdict = (question, previousAnswer = '') => {
    const normalizedQuestion = question.toLowerCase();
    const pool = isUnclearQuestion(normalizedQuestion)
      ? CONFUSED_POOL
      : ANSWER_POOLS.find(({ keywords }) => keywords.test(normalizedQuestion)) || CRYPTIC_POOL;
    return chooseFromPool(
      pool.category,
      pool.answers.map(([answer]) => answer),
      pool.answers.map(([, commentary]) => commentary),
      previousAnswer,
    );
  };

  const resetReadAloudButton = () => {
    readAloudButton.setAttribute('aria-pressed', 'false');
    readAloudLabel.textContent = 'Read aloud';
  };

  const stopReading = () => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    resetReadAloudButton();
  };

  const formatAnswerTimestamp = (date) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map((part) => [part.type, part.value]));
    return `${parts.day} ${parts.month.toUpperCase()} ${parts.year} / ${parts.hour}:${parts.minute}`;
  };

  const saveAnswer = async (question, verdict, createdAt) => {
    const sequence = nextSequence();
    // The ID is fixed before the first attempt, so a retried save can never create a duplicate.
    const record = {
      id: crypto.randomUUID(),
      category: verdict.category,
      sequence,
      question,
      answer: verdict.answer,
      commentary: verdict.commentary,
      createdAt: createdAt.toISOString(),
    };

    return { saved: await saveHistoryEntry(record), sequence, record };
  };

  // The save line follows the latest answer from this device to the account.
  let savedRecordId = null;
  const showSaveStatus = (saved, record) => {
    savedRecordId = saved ? record.id : null;
    saveConfirmation.classList.toggle('is-save-failed', !saved);
    if (!saved) {
      VoidFeedback.show(saveConfirmationText, 'Could not save on this device. Your answer is still here.', {
        type: 'error',
        action: {
          label: 'Try again',
          onClick: async () => {
            VoidFeedback.show(saveConfirmationText, 'Saving…', { announce: false });
            showSaveStatus(await saveHistoryEntry(record), record);
          },
        },
      });
      return;
    }
    updateSaveStatus(true);
  };
  const updateSaveStatus = (announceChange = false) => {
    if (!savedRecordId) return;
    const state = window.VoidHistory.syncState(savedRecordId);
    let message = 'Saved on this device.';
    let action;
    if (state === 'synced') message = 'Saved and synced to your account.';
    else if (state === 'failed') {
      message = 'Saved on this device, but it could not sync.';
      action = { label: 'Retry sync', onClick: () => void window.VoidHistory.retrySync() };
    } else if (state === 'pending') {
      message = navigator.onLine
        ? 'Saved on this device. Syncing to your account…'
        : 'Saved on this device. It will sync when you\'re back online.';
    }
    if (saveConfirmationText.firstChild?.textContent === message) return;
    VoidFeedback.show(saveConfirmationText, message, {
      type: state === 'failed' ? 'error' : 'success', action, announce: announceChange || state !== 'pending',
    });
  };
  window.addEventListener('voidhistorychange', () => updateSaveStatus());
  window.addEventListener('voidconnectionchange', () => updateSaveStatus());

  let savingAnswer = false;
  let lastAnswer = '';
  const revealAnswer = async (question, previousAnswer = lastAnswer, { speak = false } = {}) => {
    if (savingAnswer) return false;
    const cleanedQuestion = question.trim();
    if (!cleanedQuestion) {
      questionInput.focus();
      return false;
    }

    const verdict = getVerdict(cleanedQuestion, previousAnswer);
    lastAnswer = verdict.answer;
    const createdAt = new Date();
    savingAnswer = true;
    submitButton.disabled = true;
    const savedResult = await saveAnswer(cleanedQuestion, verdict, createdAt);
    savingAnswer = false;
    submitButton.disabled = false;

    submittedQuestion.textContent = cleanedQuestion;
    verdictCategory.textContent = verdict.category;
    verdictSequence.textContent = savedResult.sequence;
    verdictAnswer.textContent = verdict.answer;
    verdictCommentary.textContent = verdict.commentary;
    answerTimestamp.textContent = formatAnswerTimestamp(createdAt);
    showSaveStatus(savedResult.saved, savedResult.record);
    if (savedResult.saved && !readFlag(FIRST_DECISION_KEY)) {
      writeFlag(FIRST_DECISION_KEY);
      // Waits for the save confirmation to be announced before offering installation.
      window.setTimeout(announceInstallChange, 2000);
    }
    VoidFeedback.clear(dictationFeedback);
    VoidFeedback.clear(voiceFeedback);
    homePage.classList.add('is-revealed');
    triggerHapticFeedback();
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    if (speak && readControlSettings().voicePlayback !== false) {
      readVerdict({ automatic: true });
    }
    return true;
  };

  window.addEventListener('voidconnectionchange', (event) => {
    if (event.detail.state === 'Offline' && activeRecognition) {
      activeRecognition.abort();
      VoidFeedback.show(dictationFeedback, 'Voice input unavailable offline. Type your question instead.', { type: 'error' });
    }
  });

  submitButton.addEventListener('click', () => {
    primeSpeech();
    revealAnswer(currentQuestion(), lastAnswer, { speak: true });
  });

  askAgainButton.addEventListener('click', () => {
    stopReading();
    homePage.classList.remove('is-revealed');
    questionInput.value = '';
    showExampleQuestion();
    saveConfirmation.classList.remove('is-save-failed');
    savedRecordId = null;
    saveConfirmationText.textContent = '';
    VoidFeedback.clear(voiceFeedback);
    VoidFeedback.clear(dictationFeedback);
    questionInput.focus();
  });

  const showVoiceUnavailable = () => {
    resetReadAloudButton();
    VoidFeedback.show(voiceFeedback, VOICE_UNAVAILABLE_MESSAGE, { type: 'error' });
  };

  // Automatic readings fail quietly into a hint: the answer is on screen and Read aloud remains.
  const readVerdict = ({ automatic = false } = {}) => {
    const showReadingProblem = () => {
      resetReadAloudButton();
      if (automatic) {
        VoidFeedback.show(voiceFeedback, 'Select Read aloud to hear the answer.', { type: 'info', announce: false });
      } else {
        showVoiceUnavailable();
      }
    };

    if (!speechSupported()) {
      if (!automatic) showVoiceUnavailable();
      return;
    }

    try {
      const reading = speakFlatMarvin(`${verdictAnswer.textContent} ${verdictCommentary.textContent}`);
      if (!reading) {
        showReadingProblem();
        return;
      }

      reading.onend = resetReadAloudButton;
      reading.onerror = (event) => {
        resetReadAloudButton();
        if (event.error !== 'canceled' && event.error !== 'interrupted') {
          showReadingProblem();
        }
      };
      readAloudButton.setAttribute('aria-pressed', 'true');
      readAloudLabel.textContent = 'Stop reading';
      VoidFeedback.clear(voiceFeedback);
    } catch {
      showReadingProblem();
    }
  };

  readAloudButton.addEventListener('click', () => {
    if (readControlSettings().voicePlayback === false) {
      return;
    }

    if (speechSupported() && window.speechSynthesis.speaking) {
      stopReading();
      return;
    }

    readVerdict();
  });

  const offlineRecognitionMessage = 'Voice input unavailable offline. Type your question instead.';
  const MICROPHONE_DENIED_MESSAGE = 'Microphone blocked. Allow it in site settings to dictate, or type your question.';
  // Safari reports 'service-not-allowed' when the OS (not the site) blocks speech recognition:
  // the Speech Recognition privacy permission for the browser, or Dictation/Siri being off.
  const isAppleTouchDevice = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const isMac = !isAppleTouchDevice && /Macintosh/.test(navigator.userAgent);
  const RECOGNITION_SERVICE_OFF_MESSAGE = isAppleTouchDevice
    ? 'Your device is blocking speech recognition for this browser. Open Settings > Privacy & Security > Speech Recognition and allow your browser, and turn on Settings > General > Keyboard > Enable Dictation. Then reload, or type your question.'
    : isMac
      ? 'macOS is blocking speech recognition for this browser. Open System Settings > Privacy & Security > Speech Recognition and turn on Safari (or this app), and make sure Dictation is on in System Settings > Keyboard. Then quit and reopen the browser, or type your question.'
      : 'Speech recognition is turned off for this browser on this device. Check your system speech or dictation settings, or type your question.';
  // Cached so Dictate can call recognition.start() without awaiting first. Safari drops
  // the click's user activation across awaits and then rejects start() as 'not-allowed'.
  const INSECURE_CONTEXT_MESSAGE = 'Dictation needs a secure (https) connection. Open the app over https or on localhost, or type your question.';
  let knownMicrophoneState = 'unsupported';
  let activeRecognition = null;

  // After recognition reports 'not-allowed', ask for the microphone directly to find out
  // whether the microphone or the speech-recognition service is what is actually blocked.
  const diagnoseNotAllowed = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      return MICROPHONE_DENIED_MESSAGE;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      return 'Microphone access is working. Tap Dictate again; if it still fails, allow speech recognition for this site in Safari > Settings > Websites, or type your question.';
    } catch (error) {
      console.warn('Microphone probe failed:', error?.name, error?.message);
      return error?.name === 'NotAllowedError' || error?.name === 'SecurityError'
        ? MICROPHONE_DENIED_MESSAGE
        : 'No working microphone was found. Check your input device, or type your question.';
    }
  };

  const resetDictationButton = () => {
    dictationButton.setAttribute('aria-pressed', 'false');
    dictationLabel.textContent = 'Dictate';
  };

  const startDictation = async () => {
    if (activeRecognition) {
      activeRecognition.stop();
      return;
    }

    VoidFeedback.clear(dictationFeedback);
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const isOffline = connectionState === 'Offline' || navigator.onLine === false;
    const supportsLocalRecognition = Boolean(Recognition && Recognition.prototype
      && 'processLocally' in Recognition.prototype && typeof Recognition.available === 'function');
    let useLocalProcessing = isOffline;

    if (isOffline && !supportsLocalRecognition) {
      VoidFeedback.show(dictationFeedback, offlineRecognitionMessage, { type: 'error' });
      return;
    }

    if (!Recognition) {
      VoidFeedback.show(dictationFeedback, 'Speech recognition is not supported here. Type your question instead.', { type: 'error' });
      return;
    }

    const ensureLocalRecognitionAvailable = async () => {
      try {
        const availability = await Recognition.available({ langs: ['en-US'], processLocally: true });
        return availability === 'available';
      } catch {
        return false;
      }
    };

    if (isOffline && !(await ensureLocalRecognitionAvailable())) {
      VoidFeedback.show(dictationFeedback, offlineRecognitionMessage, { type: 'error' });
      return;
    }

    if (window.isSecureContext === false) {
      VoidFeedback.show(dictationFeedback, INSECURE_CONTEXT_MESSAGE, { type: 'error' });
      return;
    }

    // Never refuse based on permissions.query() alone: Safari can report 'denied' while the
    // site is actually allowed. Always try, and diagnose only if the browser rejects it.
    const microphoneState = knownMicrophoneState;

    const offlineBeforeStart = connectionState === 'Offline' || navigator.onLine === false;
    if (offlineBeforeStart && !useLocalProcessing) {
      if (!supportsLocalRecognition || !(await ensureLocalRecognitionAvailable())) {
        VoidFeedback.show(dictationFeedback, offlineRecognitionMessage, { type: 'error' });
        return;
      }
      useLocalProcessing = true;
    }

    try {
      const recognition = new Recognition();
      recognition.lang = 'en-US';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      if (useLocalProcessing) {
        recognition.processLocally = true;
      }

      recognition.onstart = () => {
        dictationLabel.textContent = 'Listening...';
        dictationButton.setAttribute('aria-pressed', 'true');
        VoidFeedback.show(dictationFeedback, 'Listening. Your typed question will be kept.', { type: 'info' });
      };
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          const existingQuestion = questionInput.value.trim();
          questionInput.value = [existingQuestion, transcript].filter(Boolean).join(' ');
          questionInput.dispatchEvent(new Event('input', { bubbles: true }));
          VoidFeedback.show(dictationFeedback, 'Voice input added. Your question is ready to edit.', { type: 'success' });
        }
      };
      recognition.onerror = (event) => {
        console.warn('Speech recognition error:', event.error, event.message || '');
        if (connectionState === 'Offline' || navigator.onLine === false) {
          VoidFeedback.show(dictationFeedback, offlineRecognitionMessage, { type: 'error' });
        } else if (event.error === 'service-not-allowed') {
          VoidFeedback.show(dictationFeedback, RECOGNITION_SERVICE_OFF_MESSAGE, { type: 'error' });
        } else if (event.error === 'not-allowed') {
          VoidFeedback.show(dictationFeedback, 'Checking microphone access...', { type: 'info' });
          void diagnoseNotAllowed().then((message) => {
            VoidFeedback.show(dictationFeedback, message, { type: 'error' });
          });
        } else if (event.error === 'network') {
          VoidFeedback.show(dictationFeedback, 'Voice recognition could not connect. Your typed question is still here.', { type: 'error' });
        } else {
          VoidFeedback.show(dictationFeedback, 'Voice input failed. Your typed question is still here.', { type: 'error' });
        }
      };
      recognition.onend = () => {
        activeRecognition = null;
        resetDictationButton();
      };

      activeRecognition = recognition;
      recognition.start();
      if (microphoneState === 'prompt') {
        VoidFeedback.show(dictationFeedback, 'Your browser will ask to use the microphone. Choose Allow to dictate.', { type: 'info' });
      }
    } catch {
      activeRecognition = null;
      resetDictationButton();
      VoidFeedback.show(dictationFeedback, isOffline
        ? offlineRecognitionMessage
        : 'Voice input failed. Your typed question is still here.', { type: 'error' });
    }
  };

  dictationButton.addEventListener('click', startDictation);

  // Only track the reported state; don't show an error up front because Safari's
  // permissions.query() can say 'denied' while the site is actually allowed.
  const showMicrophoneState = (state) => {
    knownMicrophoneState = state;
  };
  void getPermissionState('microphone').then(({ state, permission }) => {
    showMicrophoneState(state);
    permission?.addEventListener('change', () => showMicrophoneState(permission.state));
  });

  let shakeListening = false;
  const startShakeListener = () => {
    if (shakeListening || !('DeviceMotionEvent' in window) || !motionIsEnabled()) return;
    shakeListening = true;
    let previousAcceleration = null;
    let lastShakeAt = 0;

    window.addEventListener('devicemotion', (event) => {
      const acceleration = event.acceleration
        && Number.isFinite(event.acceleration.x)
        && Number.isFinite(event.acceleration.y)
        && Number.isFinite(event.acceleration.z)
        ? event.acceleration
        : event.accelerationIncludingGravity;
      if (!acceleration || !Number.isFinite(acceleration.x) || !Number.isFinite(acceleration.y) || !Number.isFinite(acceleration.z)) {
        return;
      }

      const currentAcceleration = { x: acceleration.x, y: acceleration.y, z: acceleration.z };
      if (previousAcceleration) {
        const change = Math.hypot(
          currentAcceleration.x - previousAcceleration.x,
          currentAcceleration.y - previousAcceleration.y,
          currentAcceleration.z - previousAcceleration.z,
        );
        const sensitivity = Number(readControlSettings().sensitivity) || 10;
        const threshold = Math.max(2.5, 8 - ((sensitivity - 1) * 0.5));
        const now = Date.now();

        if (change >= threshold && now - lastShakeAt > 1400) {
          lastShakeAt = now;
          const question = questionInput.value.trim() || submittedQuestion.textContent.trim() || questionInput.placeholder;
          revealAnswer(question, homePage.classList.contains('is-revealed') ? verdictAnswer.textContent : lastAnswer, { speak: true });
        }
      }
      previousAcceleration = currentAcceleration;
    });
  };
  startShakeListener();

  // The shake hint doubles as the motion prompt, so access can be granted without visiting Controls.
  const shakeNote = homePage.querySelector('.shake-note');
  const shakeNoteText = shakeNote.querySelector('[data-shake-copy]');
  const enableMotionButton = shakeNote.querySelector('[data-enable-motion]');
  const MOTION_PROMPTS = {
    enabled: ['Motion enabled. Shake your phone to decide.', 'success'],
    unverified: ['Motion enabled. Shake your phone to decide.', 'success'],
    denied: ['Shake is blocked. Allow motion in site settings.', 'error'],
    'needs-settings': ['Allow motion for this site in browser settings, then try again.', 'info'],
    error: ['Motion could not be enabled. Get a decision still works.', 'error'],
  };
  const updateShakeNote = async (result) => {
    if (!supportsMotion()) {
      shakeNote.hidden = true;
      return;
    }
    const { state } = await getPermissionState('accelerometer');
    const denied = state === 'denied' || result === 'denied';
    shakeNote.hidden = false;
    enableMotionButton.hidden = denied || motionIsEnabled();
    if (result) {
      const [message, type] = MOTION_PROMPTS[result];
      VoidFeedback.show(shakeNoteText, message, { type });
    } else {
      VoidFeedback.show(shakeNoteText, denied ? MOTION_PROMPTS.denied[0] : 'Or shake to decide.', { announce: false });
    }
  };
  enableMotionButton.addEventListener('click', async () => {
    const result = await requestMotionAccess();
    if (result === 'enabled' || result === 'unverified') startShakeListener();
    await updateShakeNote(result === 'unsupported' ? 'error' : result);
    // The button disappears once motion is settled, so focus moves to the next action.
    if (enableMotionButton.hidden) submitButton.focus();
  });
  window.addEventListener('voidmotionchange', startShakeListener);
  void updateShakeNote();

  window.addEventListener('voidconnectionchange', (event) => {
    if (event.detail.state === 'Offline' && activeRecognition) {
      activeRecognition.abort();
      VoidFeedback.show(dictationFeedback, offlineRecognitionMessage, { type: 'error' });
    }
  });
}

const controlPage = document.querySelector('.void-controls');

if (controlPage) {
  const settingsKey = 'void-control-settings';
  const settings = readControlSettings();
  const sensitivity = controlPage.querySelector('#sensitivity');
  const sensitivityValue = controlPage.querySelector('#sensitivity-value');
  const reduceMotion = controlPage.querySelector('#reduce-motion');
  const voicePlayback = controlPage.querySelector('#voice-playback');
  const motionButton = controlPage.querySelector('.motion-enable');
  const motionStatus = controlPage.querySelector('#motion-status');
  const clearHistoryButton = controlPage.querySelector('.clear-history');
  const historyCount = controlPage.querySelector('.history-count');
  const memoryFeedback = controlPage.querySelector('.memory-feedback');
  const hapticFeedback = controlPage.querySelector('#haptic-feedback');
  const hapticSupportCopy = controlPage.querySelector('#haptic-support-copy');
  const hapticSettingRow = controlPage.querySelector('#haptic-setting-row');
  const voicePlaybackStatus = controlPage.querySelector('#voice-playback-status');
  const microphoneStatus = controlPage.querySelector('#microphone-status');
  const microphoneGuidance = controlPage.querySelector('#microphone-guidance');
  const microphoneRecovery = controlPage.querySelector('#mic-recovery-steps');
  const motionRecovery = controlPage.querySelector('#motion-recovery-steps');
  // Safari has no per-site motion setting; a denial lasts until the site's data is cleared.
  if (isAppleMobile) {
    motionRecovery.textContent = 'Close this site and reopen it, then tap Enable motion. Still blocked? Settings → Safari → Advanced → Website Data → remove this site → try again';
  }
  const recognitionStatus = controlPage.querySelector('#speech-recognition-status');
  const recognitionGuidance = controlPage.querySelector('#speech-recognition-guidance');
  const motionSupportNote = controlPage.querySelector('#motion-support-note');
  const deviceMode = controlPage.querySelector('#device-mode');
  const offlineRetryPanel = controlPage.querySelector('#offline-setup-retry');
  const offlineSetupRetryButton = controlPage.querySelector('#retry-offline-setup');
  const offlineRetryCopy = offlineRetryPanel.querySelector('p');
  const motionEnableDesktop = motionButton.querySelector('.motion-enable-desktop');
  const motionEnableMobile = motionButton.querySelector('.motion-enable-mobile');
  let microphonePermissionMonitor = null;
  let accelerometerPermissionMonitor = null;
  let permissionAuditGeneration = 0;

  const updateHistoryCount = () => {
    const count = getHistoryCount();
    if (count === null) {
      historyCount.textContent = 'Unavailable';
      VoidFeedback.show(memoryFeedback, 'History storage is unavailable. Existing entries have not been confirmed as deleted.', { type: 'error' });
      return;
    }
    historyCount.textContent = `${count} ${count === 1 ? 'entry' : 'entries'}`;
  };

  const updateOfflineRetryVisibility = () => {
    const readiness = document.querySelector('[data-offline-readiness]')?.textContent;
    offlineRetryPanel.hidden = !(connectionState === 'Online' && navigator.onLine && readiness === 'Offline setup incomplete.');
  };

  const setMotionStatus = (state, guidance) => {
    motionStatus.querySelector('.desktop-status').textContent = state;
    motionStatus.querySelector('.mobile-status').textContent = state;
    motionStatus.classList.toggle('permission-denied', state === 'Denied');
    motionStatus.classList.toggle('permission-unsupported', state === 'Unsupported');
    motionStatus.classList.toggle('permission-supported', state === 'Enabled');
    motionSupportNote.textContent = guidance;
    motionRecovery.hidden = state !== 'Denied';
    motionButton.disabled = state === 'Unsupported' || state === 'Enabled';
    const buttonText = state === 'Enabled' ? 'Motion enabled' : state === 'Unsupported' ? 'Motion unsupported' : 'Enable motion';
    motionEnableDesktop.textContent = buttonText === 'Enable motion' ? 'Enable motion on a compatible mobile device' : buttonText;
    motionEnableMobile.textContent = buttonText;
  };

  const updateHapticStatus = () => {
    const supported = supportsHapticFeedback();
    hapticFeedback.disabled = !supported;
    hapticSettingRow.classList.toggle('setting-unavailable', !supported);
    hapticFeedback.checked = supported && (settings.hapticFeedback ?? true);
    hapticSupportCopy.textContent = !supported
      ? 'Unsupported · This device does not provide haptic feedback. Answers still work offline.'
      : hapticFeedback.checked
        ? 'Ready · Haptic feedback works locally and does not need a connection.'
        : 'Off · Turn it on for a brief vibration after an answer.';
  };

  const updateVoicePlaybackStatus = () => {
    if (readControlSettings().voicePlayback === false) {
      voicePlaybackStatus.textContent = 'Off · Turn on Voice playback to use Read aloud. Written answers remain available.';
      return;
    }

    if (!('speechSynthesis' in window) || !window.speechSynthesis) {
      voicePlaybackStatus.textContent = 'Unsupported · This browser does not support speech playback. Written answers remain available.';
      return;
    }

    const isOffline = connectionState === 'Offline' || navigator.onLine === false;
    let localVoiceAvailable = false;
    try {
      localVoiceAvailable = window.speechSynthesis.getVoices().some((voice) => voice.localService === true);
    } catch {
      localVoiceAvailable = false;
    }
    if (isOffline && !localVoiceAvailable) {
      voicePlaybackStatus.textContent = 'Unavailable offline · No local voice is available. Written answers remain available.';
    } else if (isOffline) {
      voicePlaybackStatus.textContent = 'Available offline · Uses a local voice. No microphone permission is needed.';
    } else {
      voicePlaybackStatus.textContent = 'Ready · Uses browser speech synthesis. No microphone permission is needed; offline use requires a local voice.';
    }
  };

  const updatePermissionAudit = async () => {
    const auditGeneration = ++permissionAuditGeneration;
    const [microphonePermission, motionPermission] = await Promise.all([
      getPermissionState('microphone'),
      getPermissionState('accelerometer'),
    ]);
    if (auditGeneration !== permissionAuditGeneration) {
      return;
    }

    if (microphonePermission.permission && !microphonePermissionMonitor) {
      microphonePermissionMonitor = microphonePermission.permission;
      microphonePermissionMonitor.addEventListener('change', updatePermissionAudit);
    }
    if (motionPermission.permission && !accelerometerPermissionMonitor) {
      accelerometerPermissionMonitor = motionPermission.permission;
      accelerometerPermissionMonitor.addEventListener('change', updatePermissionAudit);
    }

    const microphoneState = microphonePermission.state;
    const microphoneLabel = microphoneState === 'granted'
      ? 'Granted'
      : microphoneState === 'denied'
        ? 'Denied'
        : microphoneState === 'prompt'
          ? 'Not requested'
          : 'Status unavailable';
    microphoneStatus.textContent = microphoneLabel;
    microphoneStatus.classList.toggle('permission-denied', microphoneState === 'denied');
    microphoneStatus.classList.toggle('permission-unsupported', microphoneState === 'unsupported');
    microphoneStatus.classList.toggle('permission-supported', microphoneState === 'granted');
    microphoneRecovery.hidden = microphoneState !== 'denied';
    microphoneGuidance.textContent = microphoneState === 'denied'
      ? 'The browser reports microphone access as denied. If your site settings already say Allow, try Dictate anyway; some browsers (including Safari) report this incorrectly.'
      : microphoneState === 'granted'
        ? 'Microphone permission is granted. This does not guarantee speech-recognition support.'
        : microphoneState === 'prompt'
          ? 'Microphone permission has not been requested. Dictate may ask when used online.'
          : 'This browser cannot report microphone permission status. Dictate may still request access.';

    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const isOffline = connectionState === 'Offline' || navigator.onLine === false;
    let recognitionLabel;
    if (!Recognition) {
      recognitionLabel = 'Unsupported';
      recognitionGuidance.textContent = 'This browser does not support speech recognition. Typing and Get a decision still work.';
    } else if (isOffline) {
      const supportsLocalRecognition = Recognition.prototype
        && 'processLocally' in Recognition.prototype
        && typeof Recognition.available === 'function';
      if (!supportsLocalRecognition) {
        recognitionLabel = 'Unavailable offline';
      } else {
        try {
          const availability = await Recognition.available({ langs: ['en-US'], processLocally: true });
          recognitionLabel = availability === 'available' ? 'Available offline' : 'Unavailable offline';
        } catch {
          recognitionLabel = 'Unavailable offline';
        }
      }
      recognitionGuidance.textContent = recognitionLabel === 'Available offline'
        ? 'On-device recognition is available. Microphone permission is still required.'
        : 'This browser cannot recognize speech offline. Type your question instead.';
    } else {
      recognitionLabel = 'Supported online';
      recognitionGuidance.textContent = 'Recognition is provided by the browser. Offline support and microphone permission are checked separately.';
    }
    recognitionStatus.textContent = recognitionLabel;
    recognitionStatus.classList.toggle('permission-denied', recognitionLabel === 'Unavailable offline' || recognitionLabel === 'Unsupported');
    recognitionStatus.classList.toggle('permission-supported', recognitionLabel === 'Supported online' || recognitionLabel === 'Available offline');

    const touchMotionDevice = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
    if (!('DeviceMotionEvent' in window) || !touchMotionDevice) {
      setMotionStatus('Unsupported', 'This browser/device does not expose motion sensing. Get a decision still works.');
    } else if (motionPermission.state === 'denied') {
      try {
        localStorage.removeItem('void-motion-enabled');
      } catch {
        VoidFeedback.show(memoryFeedback, 'Motion permission is denied. Update this site’s browser settings.', { type: 'error' });
      }
      setMotionStatus('Denied', 'Motion permission is denied. Allow it in browser settings; internet access is not required.');
    } else if (motionPermission.state === 'unsupported') {
      let previouslyEnabled = false;
      try {
        previouslyEnabled = localStorage.getItem('void-motion-enabled') === 'true';
      } catch {
        VoidFeedback.show(memoryFeedback, 'Motion settings are unavailable in this browser.', { type: 'error' });
      }
      setMotionStatus(
        previouslyEnabled ? 'Status unavailable' : 'Not enabled',
        previouslyEnabled
          ? 'Motion was enabled earlier, but this browser cannot report current permission. Shake works only if sensor events are still allowed.'
          : 'This browser cannot report motion permission. Enable motion to request sensor access; it works without a connection.',
      );
    } else {
      let motionEnabled = motionPermission.state === 'granted';
      try {
        if (motionPermission.state === 'granted') {
          localStorage.setItem('void-motion-enabled', 'true');
        } else {
          localStorage.removeItem('void-motion-enabled');
        }
      } catch {
        VoidFeedback.show(memoryFeedback, 'Motion settings are unavailable in this browser.', { type: 'error' });
      }
      setMotionStatus(
        motionEnabled ? 'Enabled' : 'Not enabled',
        motionEnabled
          ? 'Motion is enabled. Shaking works without a connection.'
          : 'Enable motion on a compatible device. Internet access is not required.',
      );
    }

    updateVoicePlaybackStatus();
  };

  const saveSettings = () => {
    try {
      localStorage.setItem(settingsKey, JSON.stringify({
        sensitivity: Number(sensitivity.value),
        reduceMotion: reduceMotion.checked,
        voicePlayback: voicePlayback.checked,
        hapticFeedback: settings.hapticFeedback ?? true,
      }));
    } catch {
      VoidFeedback.show(memoryFeedback, 'Settings could not be saved in this browser.', { type: 'error' });
    }
  };


  const updateSensitivity = () => {
    const value = Number(sensitivity.value);
    const label = value <= 3 ? 'Firm' : value <= 7 ? 'Steady' : 'Gentle';
    const percentage = ((value - Number(sensitivity.min)) / (Number(sensitivity.max) - Number(sensitivity.min))) * 100;
    sensitivity.style.setProperty('--range-fill', `${percentage}%`);
    sensitivityValue.value = label;
    sensitivityValue.textContent = label;
    sensitivity.setAttribute('aria-valuetext', `${label} shake`);
  };

  if (Number.isFinite(Number(settings.sensitivity))) {
    sensitivity.value = String(Math.min(Number(sensitivity.max), Math.max(Number(sensitivity.min), Number(settings.sensitivity))));
  }
  reduceMotion.checked = settings.reduceMotion ?? true;
  voicePlayback.checked = settings.voicePlayback ?? true;
  deviceMode.textContent = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches
    ? 'Mobile mode'
    : 'Desktop mode';
  updateSensitivity();
  updateHistoryCount();
  window.addEventListener('voidhistorychange', updateHistoryCount);
  updateHapticStatus();
  updateOfflineRetryVisibility();
  void updatePermissionAudit();

  window.addEventListener('voidconnectionchange', () => {
    updateOfflineRetryVisibility();
    void updatePermissionAudit();
  });
  window.addEventListener('voidreadinesschange', updateOfflineRetryVisibility);
  window.addEventListener('online', updateOfflineRetryVisibility);
  window.addEventListener('offline', updateOfflineRetryVisibility);

  if (typeof window.speechSynthesis?.addEventListener === 'function') {
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      updateVoicePlaybackStatus();
    });
  }

  sensitivity.addEventListener('input', () => {
    updateSensitivity();
    saveSettings();
  });

  [reduceMotion, voicePlayback].forEach((input) => {
    input.addEventListener('change', saveSettings);
  });
  reduceMotion.addEventListener('change', applyReducedMotion);

  const themeInputs = [...controlPage.querySelectorAll('input[name="theme"]')];
  const themeSystemCurrent = controlPage.querySelector('#theme-system-current');
  const themeFeedback = controlPage.querySelector('#theme-feedback');
  // theme.js runs before this file; if a stale or partial offline copy left it out, only the
  // theme picker is unavailable instead of the whole Settings page failing to start.
  const voidTheme = window.VoidTheme;
  const showTheme = () => {
    const preference = voidTheme.getPreference();
    for (const input of themeInputs) input.checked = input.value === preference;
    const systemTheme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    themeSystemCurrent.textContent = `Follows your device's light or dark setting. Your device is using ${systemTheme} now.`;
  };
  if (!voidTheme) {
    console.error('Theme script did not load; theme options are unavailable.');
    for (const input of themeInputs) input.disabled = true;
    VoidFeedback.show(themeFeedback, 'Theme options did not load. Reload the page to change the theme.', {
      type: 'error',
      action: { label: 'Reload', onClick: () => window.location.reload() },
    });
  } else {
    for (const input of themeInputs) {
      input.addEventListener('change', () => {
        if (voidTheme.setPreference(input.value)) {
          VoidFeedback.clear(themeFeedback);
        } else {
          VoidFeedback.show(themeFeedback, 'The theme could not be saved in this browser. It will reset when you leave this page.', { type: 'error' });
        }
      });
    }
    window.addEventListener('voidthemechange', showTheme);
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', showTheme);
    showTheme();
  }


  voicePlayback.addEventListener('change', updateVoicePlaybackStatus);
  hapticFeedback.addEventListener('change', () => {
    settings.hapticFeedback = hapticFeedback.checked;
    saveSettings();
    updateHapticStatus();
  });

  const MOTION_RESULTS = {
    enabled: ['Enabled', 'Motion is enabled. Shaking works without a connection.',
      'Motion enabled for this device. No connection is needed.', 'success'],
    unverified: ['Status unavailable', 'Motion preference is on, but this browser cannot verify permission. Shaking works if sensor events are delivered.',
      'Motion preference saved. The browser could not verify sensor permission.', 'info'],
    denied: ['Denied', 'Motion permission is denied. Allow it in browser settings; internet access is not required.',
      'Motion permission denied. Get a decision still works.', 'error'],
    'needs-settings': ['Not enabled', 'Grant motion permission in this site’s browser settings. Internet access is not required.',
      'Motion permission needs approval in this site’s browser settings.', 'info'],
    error: ['Status unavailable', 'Motion permission could not be verified. Get a decision still works.',
      'Motion access could not be verified. Get a decision still works.', 'error'],
  };

  motionButton.addEventListener('click', async () => {
    const result = await requestMotionAccess();
    if (result === 'unsupported') {
      setMotionStatus('Unsupported', 'This device/browser does not support motion sensing. Get a decision still works.');
      return;
    }
    const [label, guidance, message, type] = MOTION_RESULTS[result];
    setMotionStatus(label, guidance);
    motionRecovery.hidden = result !== 'denied' && result !== 'needs-settings';
    VoidFeedback.show(memoryFeedback, message, { type });
  });

  offlineSetupRetryButton.addEventListener('click', async () => {
    if (connectionState !== 'Online' || !navigator.onLine) {
      return;
    }

    offlineSetupRetryButton.disabled = true;
    offlineRetryCopy.textContent = 'Retrying offline setup...';
    VoidFeedback.announce('Retrying offline setup...');
    setOfflineReadiness('Saving...');

    try {
      let registration = await navigator.serviceWorker.getRegistration();
      if (!registration) {
        registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
      }

      const worker = navigator.serviceWorker.controller || registration.active;
      let recached = false;
      if (worker) {
        recached = await new Promise((resolve) => {
          const timeoutId = window.setTimeout(() => {
            navigator.serviceWorker.removeEventListener('message', onMessage);
            resolve(false);
          }, 5000);
          const onMessage = (event) => {
            if (event.data?.type !== 'VOID_OFFLINE_SETUP_RESULT') {
              return;
            }
            window.clearTimeout(timeoutId);
            navigator.serviceWorker.removeEventListener('message', onMessage);
            resolve(event.data.success === true && event.data.version === OFFLINE_CACHE_NAME);
          };
          navigator.serviceWorker.addEventListener('message', onMessage);
          worker.postMessage({ type: 'VOID_RETRY_OFFLINE_SETUP' });
        });
      }

      if (!recached) {
        await registration.update();
        registration = await navigator.serviceWorker.ready;
      }

      if (!await verifyOfflineReadiness(registration)) {
        throw new Error('Offline app shell verification failed.');
      }
      VoidFeedback.show(memoryFeedback, 'Offline setup verified.', { type: 'success' });
    } catch {
      setOfflineReadiness('Offline setup incomplete.');
      VoidFeedback.show(memoryFeedback, 'Offline setup could not be completed. Your online features are unchanged.', { type: 'error' });
    } finally {
      offlineSetupRetryButton.disabled = false;
      offlineRetryCopy.textContent = 'Offline setup is incomplete. Reconnect and retry saving the core experience.';
      updateOfflineRetryVisibility();
    }
  });

  const clearHistory = async () => {
    const clearLabel = clearHistoryButton.querySelector('.clear-history-action > span');
    clearHistoryButton.disabled = true;
    clearHistoryButton.setAttribute('aria-busy', 'true');
    clearLabel.textContent = 'Clearing…';
    try {
      await window.VoidHistory.clear();
      historyCount.textContent = '0 entries';
      VoidFeedback.show(memoryFeedback, syncedLater('History cleared'), { type: 'success' });
    } catch (error) {
      VoidFeedback.show(memoryFeedback, `History could not be cleared: ${error.message}`, {
        type: 'error',
        action: { label: 'Try again', onClick: () => void clearHistory() },
      });
    } finally {
      clearHistoryButton.disabled = false;
      clearHistoryButton.removeAttribute('aria-busy');
      clearLabel.textContent = 'Clear history…';
    }
  };

  clearHistoryButton.addEventListener('click', async () => {
    const confirmed = await VoidFeedback.confirm({
      title: 'Clear all history?',
      message: `Every saved question and decision will be removed from this device now${cloudRemoval}. This cannot be undone.`,
      confirmLabel: 'Clear history',
      destructive: true,
      returnFocus: clearHistoryButton,
    });
    if (confirmed) await clearHistory();
  });

  const installStatus = controlPage.querySelector('#install-status');
  const installButton = controlPage.querySelector('.install-app');
  const installFeedback = controlPage.querySelector('.install-feedback');
  const INSTALL_COPY = {
    installed: 'Installed. Open The Void from your home screen or app list; it works offline.',
    prompt: 'Install The Void for quicker access. It opens like an app and works offline.',
    ios: 'On iPhone or iPad, tap Share in Safari, then Add to Home Screen.',
    manual: 'To install, use your browser menu (Install app or Add to Home screen). Some browsers can’t install apps.',
  };
  const updateInstallRow = () => {
    const mode = installMode();
    setText(installStatus, INSTALL_COPY[mode]);
    // Hiding the focused button would lose focus, so it moves to the status text instead.
    if (mode !== 'prompt' && document.activeElement === installButton) {
      installStatus.setAttribute('tabindex', '-1');
      installStatus.focus();
    }
    installButton.hidden = mode !== 'prompt';
  };
  installButton.addEventListener('click', async () => {
    // aria-busy rather than disabled, which would drop keyboard focus.
    if (installButton.getAttribute('aria-busy') === 'true') return;
    installButton.setAttribute('aria-busy', 'true');
    const outcome = await promptInstall();
    installButton.removeAttribute('aria-busy');
    if (outcome === 'accepted') {
      VoidFeedback.show(installFeedback, 'Installing The Void.', { type: 'success' });
    } else if (outcome === 'dismissed') {
      VoidFeedback.show(installFeedback, 'Install cancelled. You can install later from your browser menu.', { type: 'info' });
    } else {
      VoidFeedback.show(installFeedback, 'Install isn’t available right now. Try your browser menu instead.', { type: 'error' });
    }
  });
  window.addEventListener('voidinstallchange', updateInstallRow);
  updateInstallRow();

  const accountSection = controlPage.querySelector('.account-section');
  const accountEmail = controlPage.querySelector('.account-email');
  const signOutButton = controlPage.querySelector('.account-sign-out');
  const accountFeedback = controlPage.querySelector('.account-feedback');
  const signedInUser = window.VoidHistory.user;
  accountSection.hidden = !signedInUser;
  if (signedInUser) {
    accountEmail.textContent = signedInUser.email || signedInUser.displayName || 'your account';
  }

  const googleSection = controlPage.querySelector('.account-google');
  const googleStatus = controlPage.querySelector('#account-google-status');
  const googleCopy = controlPage.querySelector('#account-google-copy');
  const googleButton = controlPage.querySelector('.account-link-google');
  const linkErrors = {
    'auth/credential-already-in-use': 'That Google account is already used by another account. Choose a different Google account.',
    'auth/email-already-in-use': 'That Google account\'s email belongs to another account. Choose a different Google account.',
    'auth/provider-already-linked': 'Google is already connected to this account.',
    'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site, then try again.',
    'auth/popup-closed-by-user': 'The Google window was closed before it finished. Try again when you\'re ready.',
    'auth/cancelled-popup-request': 'The Google window was closed before it finished. Try again when you\'re ready.',
    'auth/operation-not-allowed': 'Google sign-in isn\'t turned on for this app yet.',
    'auth/unauthorized-domain': 'Google sign-in isn\'t allowed on this web address yet.',
    'auth/network-request-failed': 'Couldn\'t reach Google. Check your connection and try again.',
  };
  let linkingGoogle = false;
  let linkAttempt = 0;
  const showGoogle = (user) => {
    const providers = user?.providers || [];
    const linked = providers.includes('google.com');
    const online = navigator.onLine && connectionState !== 'Offline';
    googleSection.hidden = !user;
    googleStatus.textContent = linked ? 'Connected' : 'Not connected';
    googleButton.hidden = linked;
    googleButton.disabled = linkingGoogle || !online;
    if (linked) {
      googleCopy.textContent = providers.includes('password')
        ? 'You can sign in with Google or your password.'
        : 'You sign in with Google.';
    } else {
      googleCopy.textContent = online
        ? 'Connect your Google account to sign in with Google or your password.'
        : 'Connect your Google account when you\'re back online.';
    }
  };
  const releaseGoogleButton = () => {
    linkingGoogle = false;
    googleButton.removeAttribute('aria-busy');
    googleButton.textContent = 'Connect Google';
    showGoogle(window.VoidHistory.user);
  };
  const linkGoogle = async () => {
    const attempt = ++linkAttempt;
    linkingGoogle = true;
    googleButton.setAttribute('aria-busy', 'true');
    googleButton.textContent = 'Opening Google…';
    showGoogle(window.VoidHistory.user);
    VoidFeedback.clear(accountFeedback);
    const operation = window.VoidHistory.linkGoogle();
    watchGoogleWindow(operation, () => {
      if (attempt !== linkAttempt) return;
      linkAttempt += 1;
      releaseGoogleButton();
      VoidFeedback.show(accountFeedback, linkErrors['auth/popup-closed-by-user'], {
        type: 'error',
        action: { label: 'Try again', onClick: () => void linkGoogle() },
      });
    });
    try {
      const user = await operation;
      // A Google window finished after being treated as closed still connects the account.
      if (attempt === linkAttempt) releaseGoogleButton();
      showGoogle(user);
      VoidFeedback.show(accountFeedback, 'Google connected. You can now sign in with Google or your password.', { type: 'success' });
      googleStatus.focus();
    } catch (error) {
      // Errors from a window already treated as closed, or replaced by a retry, are stale.
      if (attempt !== linkAttempt) return;
      console.error('Connecting Google failed:', error);
      releaseGoogleButton();
      const message = linkErrors[error.code] || `Google wasn't connected: ${error.message}`;
      VoidFeedback.show(accountFeedback, message, {
        type: 'error',
        action: error.code === 'auth/provider-already-linked' ? undefined : { label: 'Try again', onClick: () => void linkGoogle() },
      });
    }
  };
  googleStatus.tabIndex = -1;
  googleButton.addEventListener('click', () => void linkGoogle());
  window.addEventListener('voidconnectionchange', () => showGoogle(window.VoidHistory.user));
  showGoogle(signedInUser);

  const signOut = async () => {
    signOutButton.disabled = true;
    signOutButton.setAttribute('aria-busy', 'true');
    signOutButton.textContent = 'Signing out…';
    try {
      await window.VoidHistory.signOut();
    } catch (error) {
      VoidFeedback.show(accountFeedback, `You're still signed in: ${error.message}`, {
        type: 'error',
        action: { label: 'Try again', onClick: () => void signOut() },
      });
      signOutButton.disabled = false;
      signOutButton.removeAttribute('aria-busy');
      signOutButton.textContent = 'Sign out';
    }
  };

  signOutButton.addEventListener('click', async () => {
    const pending = window.VoidHistory.pendingCount;
    if (pending > 0) {
      const confirmed = await VoidFeedback.confirm({
        title: 'Sign out before syncing?',
        message: `${pending} ${pending === 1 ? 'change hasn\'t' : 'changes haven\'t'} synced to your account yet. They stay saved on this device and sync the next time you sign in here.`,
        confirmLabel: 'Sign out',
        cancelLabel: 'Stay signed in',
        returnFocus: signOutButton,
      });
      if (!confirmed) return;
    }
    await signOut();
  });
}

const offlinePage = document.querySelector('.void-offline');

if (offlinePage) {
  const retryButton = offlinePage.querySelector('.offline-retry-button');
  const backButton = offlinePage.querySelector('#offline-back');
  const backLabel = offlinePage.querySelector('#offline-back-label');
  const onlineMessage = offlinePage.querySelector('#offline-online-message');
  const currentUrl = new URL(window.location.href);
  const offlineDocumentPath = new URL('./offline', currentUrl).pathname;
  let backAction = null;

  retryButton.addEventListener('click', () => {
    window.location.assign(window.location.href);
  });

  const pageTitle = (path) => ({
    './': 'Home',
    './history': 'History',
    './control': 'Settings',
    './about': 'About',
  }[path] || 'saved page');

  const hasCachedPage = async (url) => {
    if (!('caches' in window)) {
      return false;
    }
    try {
      return Boolean(await caches.match(url.href));
    } catch {
      return false;
    }
  };

  const configureBackAction = async () => {
    try {
      const referrerUrl = new URL(document.referrer);
      if (referrerUrl.origin === currentUrl.origin
        && referrerUrl.pathname !== currentUrl.pathname
        && referrerUrl.pathname !== offlineDocumentPath
        && await hasCachedPage(referrerUrl)) {
        backAction = { type: 'history', url: referrerUrl };
        backLabel.textContent = 'Go back to previous page';
        backButton.disabled = false;
        return;
      }
    } catch {
      backAction = null;
    }

    const cachedDestinations = [
      ['./', 'Home'],
      ['./history', 'History'],
      ['./control', 'Settings'],
      ['./about', 'About'],
    ];

    for (const [path, title] of cachedDestinations) {
      const destination = new URL(path, currentUrl);
      if (destination.pathname === currentUrl.pathname || !await hasCachedPage(destination)) {
        continue;
      }
      backAction = { type: 'destination', url: destination };
      backLabel.textContent = `Open saved page: ${title}`;
      backButton.disabled = false;
      return;
    }

    backAction = null;
    backLabel.textContent = 'No saved page available';
    backButton.disabled = true;
  };

  backButton.addEventListener('click', () => {
    if (!backAction) {
      return;
    }
    if (backAction.type === 'history') {
      window.history.back();
    } else {
      window.location.assign(backAction.url.href);
    }
  });

  void configureBackAction();

  const setOnlineMessageVisible = (visible) => {
    if (visible && onlineMessage.hidden) {
      VoidFeedback.announce(onlineMessage.textContent);
    }
    onlineMessage.hidden = !visible;
  };

  window.addEventListener('voidconnectionprobe', (event) => {
    setOnlineMessageVisible(event.detail.online === true);
  });

  window.addEventListener('voidconnectionchange', (event) => {
    setOnlineMessageVisible(event.detail.state === 'Online');
  });
}

if (authPage) {
  const params = new URLSearchParams(window.location.search);
  const privatePages = ['history', 'control'];
  const nextPage = privatePages.includes(params.get('next')) ? params.get('next') : './';
  const form = authPage.querySelector('#auth-form');
  const emailInput = authPage.querySelector('#auth-email');
  const passwordInput = authPage.querySelector('#auth-password');
  const signInButton = authPage.querySelector('#auth-sign-in');
  const createButton = authPage.querySelector('#auth-create');
  const googleButton = authPage.querySelector('#auth-google');
  const resetButton = authPage.querySelector('#auth-reset');
  const offlineNote = authPage.querySelector('#auth-offline-note');
  const authFeedback = authPage.querySelector('#auth-feedback');
  const actionButtons = [signInButton, createButton, googleButton, resetButton];
  const fieldErrors = new Map([
    [emailInput, authPage.querySelector('#auth-email-error')],
    [passwordInput, authPage.querySelector('#auth-password-error')],
  ]);
  let busy = false;
  let authAttempt = 0;
  let abandonGoogle = null;
  let online = connectionState === 'Online';

  const proceed = () => window.location.replace(nextPage);

  const sameAccountMessage = 'That email and password don\'t match an account. Check them, or create an account.';
  const authMessages = {
    'auth/invalid-credential': sameAccountMessage,
    'auth/invalid-login-credentials': sameAccountMessage,
    'auth/wrong-password': sameAccountMessage,
    'auth/user-not-found': sameAccountMessage,
    'auth/email-already-in-use': 'An account already uses this email. Sign in instead, or reset your password.',
    'auth/invalid-email': 'Enter a valid email address, like name@example.com.',
    'auth/missing-email': 'Enter your email address.',
    'auth/weak-password': 'Use a password with at least 6 characters.',
    'auth/missing-password': 'Enter your password.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes, or reset your password.',
    'auth/network-request-failed': 'Couldn\'t reach the sign-in service. Check your connection and try again.',
    'auth/popup-closed-by-user': 'Google sign-in was closed before it finished. Try again when you\'re ready.',
    'auth/cancelled-popup-request': 'Google sign-in was closed before it finished. Try again when you\'re ready.',
    'auth/operation-not-allowed': 'This sign-in method isn\'t turned on for this app yet.',
    'auth/unauthorized-domain': 'Google sign-in isn\'t allowed on this web address yet.',
    'auth/user-disabled': 'This account has been disabled.',
  };
  const fieldForError = {
    'auth/invalid-email': emailInput,
    'auth/missing-email': emailInput,
    'auth/email-already-in-use': emailInput,
    'auth/weak-password': passwordInput,
    'auth/missing-password': passwordInput,
  };

  const clearAuthErrors = () => {
    for (const [input, error] of fieldErrors) {
      input.removeAttribute('aria-invalid');
      input.setAttribute('aria-describedby', input.dataset.describedby || '');
      if (!input.getAttribute('aria-describedby')) input.removeAttribute('aria-describedby');
      error.hidden = true;
      error.textContent = '';
    }
  };
  for (const input of fieldErrors.keys()) {
    input.dataset.describedby = input.getAttribute('aria-describedby') || '';
  }

  const setFieldError = (input, message) => {
    const error = fieldErrors.get(input);
    error.textContent = message;
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', [input.dataset.describedby, error.id].filter(Boolean).join(' '));
  };

  const validate = ({ needsPassword, newPassword }) => {
    clearAuthErrors();
    const problems = [];
    const email = emailInput.value.trim();
    if (!email) problems.push([emailInput, 'Enter your email address.']);
    else if (emailInput.validity.typeMismatch) problems.push([emailInput, 'Enter a valid email address, like name@example.com.']);
    if (needsPassword && !passwordInput.value) problems.push([passwordInput, 'Enter your password.']);
    else if (newPassword && passwordInput.value.length < 6) problems.push([passwordInput, 'Use a password with at least 6 characters.']);
    for (const [input, message] of problems) setFieldError(input, message);
    if (problems.length) {
      problems[0][0].focus();
      VoidFeedback.show(authFeedback, `Check ${problems.length === 1 ? 'the highlighted field' : 'the highlighted fields'}: ${problems.map(([, message]) => message).join(' ')}`, { type: 'error' });
      return false;
    }
    return true;
  };

  const updateAvailability = () => {
    const blocked = !authRequired || !online;
    offlineNote.hidden = online || !authRequired;
    for (const button of actionButtons) button.disabled = busy || blocked;
  };

  const runAuthAction = async (button, busyLabel, action, retry, { googleWindow = false } = {}) => {
    const label = button.textContent;
    const attempt = ++authAttempt;
    busy = true;
    updateAvailability();
    button.setAttribute('aria-busy', 'true');
    button.textContent = busyLabel;
    VoidFeedback.show(authFeedback, busyLabel, { type: 'info' });
    const release = () => {
      busy = false;
      button.removeAttribute('aria-busy');
      button.textContent = label;
      updateAvailability();
    };
    const operation = action();
    if (googleWindow) {
      abandonGoogle = () => {
        if (attempt !== authAttempt) return;
        authAttempt += 1;
        release();
        VoidFeedback.show(authFeedback, authMessages['auth/popup-closed-by-user'], {
          type: 'error',
          action: { label: 'Try again', onClick: retry },
        });
      };
      watchGoogleWindow(operation, abandonGoogle);
    }
    try {
      // A Google window finished after being treated as closed still signs in.
      return await operation;
    } catch (error) {
      // Errors from a window already treated as closed, or replaced by a retry, are stale.
      if (attempt !== authAttempt) return null;
      console.error('Authentication failed:', error);
      const message = authMessages[error.code] || `Something went wrong: ${error.message}`;
      const field = fieldForError[error.code];
      if (field) {
        setFieldError(field, message);
        field.focus();
      }
      VoidFeedback.show(authFeedback, message, {
        type: 'error',
        action: error.code === 'auth/network-request-failed' || !field ? { label: 'Try again', onClick: retry } : undefined,
      });
      return null;
    } finally {
      if (attempt === authAttempt) release();
    }
  };

  const submit = async (intent) => {
    const creating = intent === 'create';
    if (!validate({ needsPassword: true, newPassword: creating })) return;
    const button = creating ? createButton : signInButton;
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const done = await runAuthAction(
      button,
      creating ? 'Creating account…' : 'Signing in…',
      async () => {
        await (creating ? window.VoidHistory.createAccount(email, password) : window.VoidHistory.signIn(email, password));
        return true;
      },
      () => void submit(intent),
    );
    if (done) {
      VoidFeedback.show(authFeedback, creating ? 'Account created. Opening the void…' : 'Signed in. Opening the void…', { type: 'success' });
      proceed();
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit(authPage.querySelector('.auth-main').dataset.authMode);
  });

  for (const button of authPage.querySelectorAll('[data-auth-switch]')) {
    button.addEventListener('click', () => {
      clearAuthErrors();
      if (authRequired) VoidFeedback.clear(authFeedback);
    });
  }

  const signInWithGoogle = async () => {
    clearAuthErrors();
    const result = await runAuthAction(googleButton, 'Opening Google…', () => window.VoidHistory.signInWithGoogle(), () => void signInWithGoogle(), { googleWindow: true });
    if (result === 'signed-in') {
      VoidFeedback.show(authFeedback, 'Signed in with Google. Opening the void…', { type: 'success' });
      proceed();
    }
  };
  googleButton.addEventListener('click', () => void signInWithGoogle());
  // Going Back from Google's redirect page restores this page mid-action; release it right away.
  window.addEventListener('pageshow', (event) => { if (event.persisted) abandonGoogle?.(); });

  const resetPassword = async () => {
    if (!validate({ needsPassword: false, newPassword: false })) return;
    const email = emailInput.value.trim();
    const sent = await runAuthAction(resetButton, 'Sending reset link…', async () => {
      await window.VoidHistory.resetPassword(email);
      return true;
    }, () => void resetPassword());
    if (sent) {
      VoidFeedback.show(authFeedback, `If an account exists for ${email}, a password reset link is on its way. Check your inbox.`, { type: 'success' });
    }
  };
  resetButton.addEventListener('click', () => void resetPassword());

  window.addEventListener('voidconnectionchange', (event) => {
    online = event.detail.state === 'Online';
    updateAvailability();
  });

  if (!authRequired) {
    VoidFeedback.show(authFeedback, 'Accounts aren\'t set up on this copy of the app. Your decisions are saved on this device only.', {
      type: 'info',
      action: { label: 'Go to Ask', onClick: () => window.location.assign('./') },
    });
  } else if (window.VoidHistory.user) {
    proceed();
  } else {
    if (params.has('signed-out')) {
      VoidFeedback.show(authFeedback, 'You\'re signed out. Your decisions are hidden on this device until you sign in again.', { type: 'success' });
    }
    window.addEventListener('voidauthchange', (event) => {
      if (event.detail.user && !busy) proceed();
    });
    window.VoidHistory.completeRedirect().catch((error) => {
      VoidFeedback.show(authFeedback, authMessages[error.code] || `Google sign-in didn't finish: ${error.message}`, {
        type: 'error',
        action: { label: 'Try again', onClick: () => void signInWithGoogle() },
      });
    });
  }
  updateAvailability();
}
})().catch((error) => {
  console.error('Application initialization failed:', error);
  const message = document.createElement('p');
  message.className = 'sync-notice has-error';
  document.querySelector('main')?.prepend(message);
  VoidFeedback.show(message, `The app could not initialize: ${error.message}`, {
    type: 'error',
    action: { label: 'Reload', onClick: () => window.location.reload() },
  });
});
