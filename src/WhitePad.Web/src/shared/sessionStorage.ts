// Invalidate pending saves (including pagehide) as well as data already on disk.
const SIGN_OUT_KEY = 'whitepad.signedOut';
let signedOut = false;

function clearPrivateData() {
  signedOut = true;
  for (const area of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[area];
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i);
        if (key && /^whitepad(?:\.(?:board\.|studentSession\.|staffCode)|:teacher(?:Token|Room):)/.test(key))
          storage.removeItem(key);
      }
    } catch {
      // Storage can be unavailable in private browsing.
    }
  }
}

export function endBrowserSession() {
  clearPrivateData();
  try { window.localStorage.setItem(SIGN_OUT_KEY, crypto.randomUUID()); } catch { /* blocked */ }
}

export function canSaveSession() { return !signedOut; }

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== SIGN_OUT_KEY) return;
    clearPrivateData();
    window.location.replace('/');
  });
  // A browser history snapshot can predate sign-out or a change of account.
  window.addEventListener('pageshow', event => {
    if (event.persisted) window.location.reload();
  });
}
