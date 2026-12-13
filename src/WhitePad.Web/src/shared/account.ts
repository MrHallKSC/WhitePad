import { endBrowserSession } from './sessionStorage';
import { useEffect, useState } from 'react';

/** Who is signed in (/api/me). Always signed out when school sign-in is off. */
export interface Account {
  signedIn: boolean;
  name: string | null;
  username: string | null;
  isTeacher: boolean;
}

export const SIGNED_OUT: Account = { signedIn: false, name: null, username: null, isTeacher: false };

export function parseAccount(value: unknown): Account {
  const account = (value ?? {}) as Partial<Record<keyof Account, unknown>>;
  if (account.signedIn !== true) return SIGNED_OUT;
  return {
    signedIn: true,
    name: typeof account.name === 'string' && account.name.trim() ? account.name.trim() : 'Signed in',
    username: typeof account.username === 'string' ? account.username : null,
    isTeacher: account.isTeacher === true,
  };
}

export async function fetchAccount(): Promise<Account> {
  try {
    const response = await fetch('/api/me', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return SIGNED_OUT;
    return parseAccount(await response.json());
  } catch {
    return SIGNED_OUT;
  }
}

/** The account (always signed out when enabled is false), or null while it's being fetched. */
export function useAccount(enabled: boolean): Account | null {
  // Remembers which setting the account was fetched for, so the render where
  // enabled has just turned on says "fetching" rather than "signed out".
  const [state, setState] = useState<{ enabled: boolean; account: Account } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void fetchAccount().then(account => {
      if (!cancelled) setState({ enabled, account });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  if (!enabled) return SIGNED_OUT;
  return state?.enabled === enabled ? state.account : null;
}

/** This page's path and query, without the ?signin= marker. */
export function currentReturnUrl(location: Pick<Location, 'pathname' | 'search'> = window.location): string {
  const params = new URLSearchParams(location.search);
  params.delete('signin');
  const query = params.toString();
  return `${location.pathname}${query ? `?${query}` : ''}`;
}

/**
 * Where to send someone to sign in. silent: only if no sign-in page is needed
 * (already signed in to Microsoft); the server comes back with ?signin=none
 * otherwise.
 */
export function signInUrl(returnUrl: string, silent = false): string {
  const params = new URLSearchParams({ returnUrl });
  if (silent) params.set('silent', '1');
  return `/auth/signin?${params.toString()}`;
}

/** True when this page came back from a silent sign-in that wasn't possible. */
export function silentSignInFailed(search: string = window.location.search): boolean {
  return new URLSearchParams(search).get('signin') === 'none';
}

/** Takes the ?signin= marker out of the address bar without reloading. */
export function clearSignInMarker() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('signin')) return;
    url.searchParams.delete('signin');
    window.history.replaceState(window.history.state, '', url.toString());
  } catch {
    // Cosmetic only.
  }
}

const ATTEMPT_KEY = 'whitepad.signInAttempt';
const ATTEMPT_WINDOW_MS = 60_000;

/**
 * Sends the browser to sign in automatically, at most once a minute per tab,
 * so a sign-in that keeps coming back signed out (blocked cookies, say) shows
 * a button instead of looping. Returns false when it didn't redirect.
 */
export function autoSignIn(returnUrl: string, silent: boolean, now = Date.now()): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(ATTEMPT_KEY));
    if (Number.isFinite(last) && now - last >= 0 && now - last < ATTEMPT_WINDOW_MS) return false;
    window.sessionStorage.setItem(ATTEMPT_KEY, String(now));
  } catch {
    return false; // Can't remember the attempt, so don't risk a loop.
  }
  window.location.assign(signInUrl(returnUrl, silent));
  return true;
}

/** Signs out (a form post, so nothing signs people out by prefetching a link). */
export function signOut(returnUrl = '/') {
  endBrowserSession();
  const form = document.createElement('form');
  form.method = 'post';
  form.action = `/auth/signout?${new URLSearchParams({ returnUrl }).toString()}`;
  document.body.appendChild(form);
  form.submit();
}
