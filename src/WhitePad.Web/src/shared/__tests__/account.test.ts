import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  autoSignIn,
  currentReturnUrl,
  parseAccount,
  signInUrl,
  silentSignInFailed,
  SIGNED_OUT,
} from '../account';
import { parseServerSettings, schoolFeatureNote } from '../serverSettings';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe('account', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads /api/me, treating anything odd as signed out', () => {
    expect(parseAccount({ signedIn: true, name: ' Ada ', username: 'ada@school.test', isTeacher: false }))
      .toEqual({ signedIn: true, name: 'Ada', username: 'ada@school.test', isTeacher: false });
    expect(parseAccount({ signedIn: true, name: '', isTeacher: true }).name).toBe('Signed in');
    expect(parseAccount({ signedIn: 'yes', isTeacher: true })).toEqual(SIGNED_OUT);
    expect(parseAccount(null)).toEqual(SIGNED_OUT);
  });

  it('builds sign-in links back to this page, without the signin marker', () => {
    const returnUrl = currentReturnUrl({ pathname: '/join', search: '?roomId=r&token=t&signin=none' });
    expect(returnUrl).toBe('/join?roomId=r&token=t');
    expect(signInUrl(returnUrl)).toBe('/auth/signin?returnUrl=%2Fjoin%3FroomId%3Dr%26token%3Dt');
    expect(signInUrl('/teacher', true)).toBe('/auth/signin?returnUrl=%2Fteacher&silent=1');
    expect(currentReturnUrl({ pathname: '/teacher', search: '?signin=none' })).toBe('/teacher');
  });

  it('spots a silent sign-in that came back signed out', () => {
    expect(silentSignInFailed('?roomId=r&signin=none')).toBe(true);
    expect(silentSignInFailed('?roomId=r')).toBe(false);
  });

  it('signs in automatically at most once a minute, so it never loops', () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { sessionStorage: memoryStorage(), location: { assign } });

    expect(autoSignIn('/teacher', true, 1_000_000)).toBe(true);
    expect(assign).toHaveBeenCalledWith('/auth/signin?returnUrl=%2Fteacher&silent=1');
    expect(autoSignIn('/teacher', true, 1_030_000)).toBe(false);
    expect(autoSignIn('/teacher', false, 1_061_000)).toBe(true);
    expect(assign).toHaveBeenCalledTimes(2);
  });

  it('does not sign in automatically when it cannot remember trying', () => {
    const assign = vi.fn();
    const broken = memoryStorage();
    broken.setItem = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('window', { sessionStorage: broken, location: { assign } });

    expect(autoSignIn('/teacher', true)).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('server settings', () => {
  it('defaults to sign-in off and anonymous students allowed', () => {
    expect(parseServerSettings({})).toEqual({
      staffCodeRequired: false, schoolData: false, auth: 'none', anonymousStudents: true,
    });
    expect(parseServerSettings({ auth: 'entra', anonymousStudents: false }).auth).toBe('entra');
    expect(parseServerSettings({ auth: 'google' }).auth).toBe('none');
    expect(parseServerSettings({ anonymousStudents: false }).anonymousStudents).toBe(false);
  });

  it('explains the greyed-out school features for each set-up', () => {
    const base = parseServerSettings({});
    expect(schoolFeatureNote(base)).toMatch(/school server/);
    expect(schoolFeatureNote({ ...base, auth: 'entra' })).toMatch(/class data/);
    expect(schoolFeatureNote({ ...base, schoolData: true })).toBe('Coming soon');
  });
});
