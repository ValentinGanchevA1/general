import { getInitialNotification, getToken, onTokenRefresh } from '@react-native-firebase/messaging';

import { api } from '@/api/client';
import { tokenStore } from '@/api/tokenStore';
import { navigationRef } from '@/navigation/navigationRef';
import { flushPendingNotificationReentry, registerPushToken, setupNotificationHandlers, unregisterPushToken } from './pushNotifications';

jest.mock('react-native', () => ({ Platform: { OS: 'android', Version: 32 } }));
jest.mock('@react-native-firebase/app', () => ({ getApps: () => [{}] }));
jest.mock('@react-native-firebase/messaging', () => ({
  getInitialNotification: jest.fn(),
  getMessaging: jest.fn(),
  getToken: jest.fn(),
  onMessage: () => jest.fn(),
  onNotificationOpenedApp: () => jest.fn(),
  onTokenRefresh: jest.fn(),
}));
jest.mock('@/api/client', () => ({ api: { post: jest.fn(), delete: jest.fn() } }));
jest.mock('@/api/tokenStore', () => ({ tokenStore: { getSessionGeneration: jest.fn() } }));
jest.mock('@/navigation/focusUserOnMap', () => ({ focusUserOnMapViaRef: jest.fn() }));
jest.mock('@/navigation/navigationRef', () => ({
  navigationRef: { isReady: jest.fn(), navigate: jest.fn() },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => { resolve = complete; });
  return { promise, resolve };
}

describe('device push session lifecycle', () => {
  let generation = 0;

  beforeEach(() => {
    jest.resetAllMocks();
    generation += 2;
    jest.mocked(tokenStore.getSessionGeneration).mockImplementation(() => generation);
    jest.mocked(getToken).mockResolvedValue('current-device-token');
    jest.mocked(getInitialNotification).mockResolvedValue(null);
    jest.mocked(onTokenRefresh).mockReturnValue(jest.fn());
    jest.mocked(navigationRef.isReady).mockReturnValue(true);
  });

  it('discards native token results from the previous account', async () => {
    const token = deferred<string>();
    jest.mocked(getToken).mockReturnValueOnce(token.promise);
    const registration = registerPushToken();
    await Promise.resolve();
    expect(getToken).toHaveBeenCalledTimes(1);

    generation += 1;
    token.resolve('previous-device-token');
    await registration;

    expect(api.post).not.toHaveBeenCalled();
    await registerPushToken();
    expect(api.post).toHaveBeenCalledWith(
      '/notifications/device-token',
      { token: 'current-device-token', platform: 'android' },
      { sessionGeneration: generation },
    );
  });

  it('waits for dispatched registration and removes both tracked and current tokens on logout', async () => {
    const post = deferred<unknown>();
    jest.mocked(api.post).mockReturnValueOnce(post.promise);
    const unsubscribe = setupNotificationHandlers(jest.fn());
    const refresh = jest.mocked(onTokenRefresh).mock.lastCall?.[1];
    if (!refresh) throw new Error('Token refresh handler was not installed');
    refresh('rotated-device-token');
    const cleanup = unregisterPushToken();
    refresh('late-device-token');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.delete).not.toHaveBeenCalled();

    post.resolve(undefined);
    await cleanup;
    for (const token of ['rotated-device-token', 'current-device-token']) {
      expect(api.delete).toHaveBeenCalledWith('/notifications/device-token', {
        data: { token }, sessionGeneration: generation,
      });
    }
    unsubscribe();
  });

  it('drops queued notification taps after the authenticated session changes', async () => {
    const initial = deferred<Awaited<ReturnType<typeof getInitialNotification>>>();
    jest.mocked(getInitialNotification).mockReturnValueOnce(initial.promise);
    jest.mocked(navigationRef.isReady).mockReturnValue(false);
    const navigate = jest.fn();
    const unsubscribe = setupNotificationHandlers(navigate);
    initial.resolve({ data: { type: 'friend_request' }, messageId: 'earlier-tap', fcmOptions: {} });
    await initial.promise;
    expect(navigationRef.isReady).toHaveBeenCalled();

    generation += 1;
    jest.mocked(navigationRef.isReady).mockReturnValue(true);
    flushPendingNotificationReentry();
    expect(navigate).not.toHaveBeenCalled();
    expect(navigationRef.navigate).not.toHaveBeenCalled();
    unsubscribe();
  });
});
