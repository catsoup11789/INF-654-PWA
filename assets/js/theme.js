// Applies the saved theme before the page is painted. Dark is the default; "system" follows the device.
(() => {
  const storageKey = 'void-theme';
  const preferences = ['dark', 'light', 'system'];
  const root = document.documentElement;
  const systemLight = window.matchMedia('(prefers-color-scheme: light)');

  let unsavedPreference = null;

  const getPreference = () => {
    if (unsavedPreference) return unsavedPreference;
    try {
      const saved = localStorage.getItem(storageKey);
      return preferences.includes(saved) ? saved : 'dark';
    } catch {
      return 'dark';
    }
  };

  const apply = () => {
    const preference = getPreference();
    const theme = preference === 'system' ? (systemLight.matches ? 'light' : 'dark') : preference;
    root.dataset.theme = theme;
    root.dataset.themePreference = preference;
    const themeColor = getComputedStyle(root).getPropertyValue('--bg').trim();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && themeColor) meta.content = themeColor;
    window.dispatchEvent(new CustomEvent('voidthemechange', { detail: { preference, theme } }));
  };

  const setPreference = (preference) => {
    if (!preferences.includes(preference)) return false;
    let saved = true;
    try {
      localStorage.setItem(storageKey, preference);
      unsavedPreference = null;
    } catch {
      unsavedPreference = preference;
      saved = false;
    }
    apply();
    return saved;
  };

  systemLight.addEventListener('change', () => {
    if (getPreference() === 'system') apply();
  });
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey) apply();
  });

  window.VoidTheme = {
    getPreference,
    setPreference,
    get theme() {
      return root.dataset.theme;
    },
  };
  apply();
})();
