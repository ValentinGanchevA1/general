import React from 'react';
import { act, render } from '@testing-library/react-native';

import { placeDeepLinkQueue } from '@/features/places/placeDeepLink';
import { AppNavigator } from './AppNavigator';
import { navigationRef } from './navigationRef';

const user = { id: 'test-user' };
const placeId = '11111111-1111-4111-8111-111111111111';
const mockDispatch = jest.fn();
const mockIsReady = jest.fn();
const mockGetCurrentRoute = jest.fn();
const mockNavigate = jest.fn();
let mockFinishNavigationMount: () => void;

function initialState() {
  return {
    auth: { user, restoring: false, profileSetupComplete: true },
    ageEligibility: { userId: user.id, phase: 'eligible' },
    termsAcceptance: { userId: user.id, phase: 'required', deferredForSession: false },
    worldModes: { ownerId: user.id, hydrated: true, firstRunPending: false },
  };
}

let mockState: ReturnType<typeof initialState>;

jest.mock('@react-navigation/native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const actual = jest.requireActual<typeof import('@react-navigation/native')>('@react-navigation/native');
  return {
    ...actual,
    NavigationContainer: React.forwardRef(function MockNavigationContainer(
      { onReady }: { onReady: () => void },
      ref: React.ForwardedRef<unknown>,
    ) {
      React.useImperativeHandle(ref, () => ({
        isReady: mockIsReady,
        getCurrentRoute: mockGetCurrentRoute,
        navigate: mockNavigate,
      }), []);
      React.useEffect(() => {
        mockFinishNavigationMount = onReady;
      }, [onReady]);
      return null;
    }),
  };
});

jest.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({ Navigator: () => null, Screen: () => null }),
}));
jest.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({ Navigator: () => null, Screen: () => null }),
}));
jest.mock('@/hooks/redux', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: typeof mockState) => unknown) => selector(mockState),
}));
jest.mock('@/features/worldModes/worldModes', () => ({ WORLD_MODES_ENABLED: true }));
jest.mock('@/screens/MapScreen', () => ({ MapScreen: () => null }));
jest.mock('react-native-maps', () => ({ Marker: () => null }));
jest.mock('@/components/Brand/BrandLogo', () => ({ BrandLogo: () => null }));
jest.mock('@/components/Brand/NexaLaunchSurfaceContext', () => ({
  useNexaLaunchInteractionsReady: () => false,
}));
jest.mock('@/lib/pushNotifications', () => ({
  registerPushToken: jest.fn(),
  setupNotificationHandlers: jest.fn(),
}));
jest.mock('@/lib/sentry', () => ({
  navigationIntegration: { registerNavigationContainer: jest.fn() },
}));

function finishNavigationMount() {
  act(() => {
    mockIsReady.mockReturnValue(true);
    mockFinishNavigationMount();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState = initialState();
  mockIsReady.mockReturnValue(false);
  mockGetCurrentRoute.mockReturnValue({ name: 'TermsAcceptance' });
  placeDeepLinkQueue.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('keeps a place link queued while the container unmounts and retries when the new container is ready', () => {
  const screen = render(<AppNavigator />);
  finishNavigationMount();
  act(() => {
    placeDeepLinkQueue.enqueueUrl(`nexa://place/${placeId}`);
  });
  const getCurrentRoute = jest.spyOn(navigationRef, 'getCurrentRoute');

  mockState.termsAcceptance.phase = 'accepted';
  mockState.worldModes.hydrated = false;
  screen.rerender(<AppNavigator />);

  expect(screen.getByLabelText('Loading your NEXUS preferences')).toBeTruthy();
  expect(navigationRef.current).toBeNull();
  expect(getCurrentRoute).not.toHaveBeenCalled();
  expect(placeDeepLinkQueue.getSnapshot()).toBe(placeId);
  expect(mockNavigate).not.toHaveBeenCalled();

  mockIsReady.mockReturnValue(false);
  mockGetCurrentRoute.mockReturnValue({ name: 'Main' });
  mockState.worldModes.hydrated = true;
  screen.rerender(<AppNavigator />);
  expect(placeDeepLinkQueue.getSnapshot()).toBe(placeId);
  expect(mockNavigate).not.toHaveBeenCalled();

  finishNavigationMount();
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith('PlaceDetail', { placeId });
  expect(placeDeepLinkQueue.getSnapshot()).toBeNull();
});

it('checks live readiness even after onReady has fired', () => {
  const screen = render(<AppNavigator />);
  finishNavigationMount();
  mockGetCurrentRoute.mockClear();

  mockIsReady.mockReturnValue(false);
  mockState.termsAcceptance.phase = 'accepted';
  screen.rerender(<AppNavigator />);

  expect(mockGetCurrentRoute).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
});

it.each([
  [true, 'Main'],
  [false, 'ProfileCreation'],
] as const)('leaves TermsAcceptance after acceptance (profile complete: %s)', (profileSetupComplete, destination) => {
  mockState.auth.profileSetupComplete = profileSetupComplete;
  const screen = render(<AppNavigator />);
  finishNavigationMount();
  expect(mockNavigate).not.toHaveBeenCalled();

  mockState.termsAcceptance.phase = 'accepted';
  screen.rerender(<AppNavigator />);

  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith(destination);
});

it('allows a session deferral to leave TermsAcceptance once the age gate is satisfied', () => {
  mockState.ageEligibility.phase = 'required';
  mockState.termsAcceptance.deferredForSession = true;
  const screen = render(<AppNavigator />);
  finishNavigationMount();
  expect(mockNavigate).not.toHaveBeenCalled();

  mockState.ageEligibility.phase = 'eligible';
  screen.rerender(<AppNavigator />);

  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith('Main');
});
