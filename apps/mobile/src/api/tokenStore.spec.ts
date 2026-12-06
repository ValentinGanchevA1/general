/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports --
   module isolation: resetModules() + sync require() to reset the store's
   module-level cache and get fresh mock instances per case (babel keeps import()
   as native ESM, which jest can't run without experimental flags). */
import type { AuthTokens } from '@g88/shared';

// The store keeps a module-level cache, so each case loads a fresh module via
// jest.resetModules() to start from an empty (unloaded) cache + fresh mocks.
async function freshModules() {
  jest.resetModules();
  const Keychain = require('react-native-keychain');
  const asMod = require('@react-native-async-storage/async-storage');
  const AsyncStorage = asMod.default ?? asMod;
  await AsyncStorage.clear();
  const { tokenStore } = require('./tokenStore');
  return { Keychain, AsyncStorage, tokenStore };
}

const TOKENS: AuthTokens = {
  accessToken: 'acc-1',
  refreshToken: 'ref-1',
  expiresAt: '2026-06-14T00:15:00Z',
};

const LEGACY = { access: 'g88:access_token', refresh: 'g88:refresh_token' } as const;

describe('tokenStore (encrypted)', () => {
  it('round-trips tokens through the keychain (not AsyncStorage)', async () => {
    const { tokenStore, Keychain, AsyncStorage } = await freshModules();
    await tokenStore.set(TOKENS);

    expect(await tokenStore.getAccessToken()).toBe('acc-1');
    expect(await tokenStore.getRefreshToken()).toBe('ref-1');
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'g88',
      JSON.stringify({ accessToken: 'acc-1', refreshToken: 'ref-1' }),
      { service: 'g88.auth.tokens' },
    );
    // No plaintext copy left in AsyncStorage.
    expect(await AsyncStorage.getItem(LEGACY.access)).toBeNull();
  });

  it('coalesces concurrent first reads into a single keychain load', async () => {
    const { tokenStore, Keychain } = await freshModules();
    // Seed the keychain directly (not via tokenStore.set) so the module cache is
    // still unloaded when the concurrent reads fire — mirrors several API
    // requests hitting the interceptor at startup before any token is read.
    await Keychain.setGenericPassword(
      'g88',
      JSON.stringify({ accessToken: 'acc-1', refreshToken: 'ref-1' }),
      { service: 'g88.auth.tokens' },
    );
    Keychain.getGenericPassword.mockClear();

    const [a, b, c] = await Promise.all([
      tokenStore.getAccessToken(),
      tokenStore.getRefreshToken(),
      tokenStore.getAccessToken(),
    ]);

    expect([a, b, c]).toEqual(['acc-1', 'ref-1', 'acc-1']);
    expect(Keychain.getGenericPassword).toHaveBeenCalledTimes(1);
  });

  it('returns null when nothing is stored', async () => {
    const { tokenStore } = await freshModules();
    expect(await tokenStore.getAccessToken()).toBeNull();
    expect(await tokenStore.getRefreshToken()).toBeNull();
  });

  it('clear() wipes the keychain entry and the cache', async () => {
    const { tokenStore, Keychain } = await freshModules();
    await tokenStore.set(TOKENS);
    await tokenStore.clear();

    expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({ service: 'g88.auth.tokens' });
    expect(await tokenStore.getAccessToken()).toBeNull();
  });

  it('notifies transport subscribers on replacement and clear, but not same-session refresh', async () => {
    const { tokenStore } = await freshModules();
    const listener = jest.fn(() => tokenStore.getSessionGeneration());
    const unsubscribe = tokenStore.subscribeSessionGeneration(listener);
    await tokenStore.set(TOKENS);
    const generation = tokenStore.getSessionGeneration();
    expect(listener).toHaveBeenCalledTimes(1);
    await tokenStore.set({ ...TOKENS, accessToken: 'refreshed' }, generation);
    expect(listener).toHaveBeenCalledTimes(1);
    await tokenStore.clear();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    await tokenStore.set(TOKENS);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('migrates legacy plaintext AsyncStorage tokens into the keychain, once', async () => {
    const { tokenStore, Keychain, AsyncStorage } = await freshModules();
    // Seed the pre-encryption plaintext tokens.
    await AsyncStorage.multiSet([
      [LEGACY.access, 'legacy-acc'],
      [LEGACY.refresh, 'legacy-ref'],
    ]);

    // First read migrates: returns the value, persists to keychain, clears legacy.
    expect(await tokenStore.getAccessToken()).toBe('legacy-acc');
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'g88',
      JSON.stringify({ accessToken: 'legacy-acc', refreshToken: 'legacy-ref' }),
      { service: 'g88.auth.tokens' },
    );
    expect(await AsyncStorage.getItem(LEGACY.access)).toBeNull();
    expect(await AsyncStorage.getItem(LEGACY.refresh)).toBeNull();
  });

  it('does not migrate when only one legacy key is present', async () => {
    const { tokenStore, Keychain, AsyncStorage } = await freshModules();
    await AsyncStorage.setItem(LEGACY.access, 'orphan');

    expect(await tokenStore.getAccessToken()).toBeNull();
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  });
});

describe('tokenStore session isolation', () => {
  const replacement: AuthTokens = { ...TOKENS, accessToken: 'acc-2', refreshToken: 'ref-2' };

  it('rejects stale rotation and stale clearing after a new login', async () => {
    const { tokenStore, Keychain } = await freshModules();
    await tokenStore.set(TOKENS);
    const previous = tokenStore.getGeneration();
    await tokenStore.set(replacement);
    Keychain.setGenericPassword.mockClear();
    Keychain.resetGenericPassword.mockClear();
    await expect(tokenStore.rotateIfCurrent(previous, TOKENS)).resolves.toBe(false);
    await expect(tokenStore.clearIfCurrent(previous)).resolves.toBe(false);
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
    expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
    expect(await tokenStore.getAccessToken()).toBe('acc-2');
  });

  it('serializes an in-flight rotation before logout and replacement login', async () => {
    const { tokenStore, Keychain } = await freshModules();
    await tokenStore.set(TOKENS);
    const previous = tokenStore.getGeneration();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const entered = new Promise<void>(resolve => { started = resolve; });
    Keychain.setGenericPassword.mockImplementationOnce(async () => {
      started();
      await gate;
      return true;
    });
    const rotation = tokenStore.rotateIfCurrent(previous, TOKENS);
    await entered;
    Keychain.resetGenericPassword.mockClear();
    const clearing = tokenStore.clear();
    const login = tokenStore.set(replacement);
    expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
    release();
    await expect(rotation).resolves.toBe(false);
    await Promise.all([clearing, login]);
    expect(await tokenStore.getAccessToken()).toBe('acc-2');
    expect(Keychain.resetGenericPassword).toHaveBeenCalledTimes(1);
    expect(Keychain.setGenericPassword).toHaveBeenLastCalledWith(
      'g88', JSON.stringify({ accessToken: 'acc-2', refreshToken: 'ref-2' }),
      { service: 'g88.auth.tokens' },
    );
  });
});
