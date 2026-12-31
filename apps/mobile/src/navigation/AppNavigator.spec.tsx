import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { nexaSpatialLensStore } from '@/features/map/nexaSpatialLens.store';
import { placeDeepLinkQueue } from '@/features/places/placeDeepLink';
import { AppNavigator } from './AppNavigator';
import { navigationRef } from './navigationRef';

const user = { id: 'test-user' };
const placeId = '11111111-1111-4111-8111-111111111111';
let mockMandatoryWalkthrough = false;
let mockCondensed: boolean | undefined;
let mockRootRoutes: string[] = [];
jest.mock('@/features/onboarding/walkthrough', () => ({
  get MANY_WORLDS_WALKTHROUGH_ENABLED() { return mockMandatoryWalkthrough; },
}));
const mockDispatch = jest.fn();
const mockIsReady = jest.fn();
const mockGetCurrentRoute = jest.fn();
const mockNavigate = jest.fn();
let mockFinishNavigationMount: () => void;

function initialState() {
  return {
    auth: { user, sessionGeneration: 1, restoring: false, profileSetupComplete: true },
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
      { onReady, children }: { onReady: () => void; children: React.ReactNode },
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
      return <>{children}</>;
    }),
  };
});

jest.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({
    Navigator: ({ children }: { children: React.ReactNode }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      const names = (nodes: React.ReactNode): string[] => React.Children.toArray(nodes).flatMap((node) => {
        if (!React.isValidElement<{ name?: string; children?: React.ReactNode }>(node)) return [];
        if (node.props.name === 'ProfileCreation' && typeof node.props.children === 'function') {
          const setup = (node.props.children as () => React.ReactElement<{ condensed: boolean }>)();
          mockCondensed = setup.props.condensed;
        }
        return node.props.name ? [node.props.name] : names(node.props.children);
      });
      mockRootRoutes = names(children);
      return null;
    },
    Screen: () => null,
  }),
}));
jest.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({ Navigator: () => null, Screen: () => null }),
}));
jest.mock('@/hooks/redux', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: typeof mockState) => unknown) => selector(mockState),
}));
jest.mock('@/features/worldModes/worldModes', () => ({ WORLD_MODES_ENABLED: true }));
jest.mock('@/components/AmbientToastHost', () => ({ AmbientToastHost: () => null }));
jest.mock('@/components/AppAlertHost', () => ({ AppAlertHost: () => null }));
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
  mockDispatch.mockReset().mockImplementation(() => ({
    unwrap: () => Promise.resolve({ id: user.id, profileComplete: mockState.auth.profileSetupComplete }),
  }));
  mockMandatoryWalkthrough = false;
  mockRootRoutes = [];
  mockCondensed = undefined;
  mockState = initialState();
  mockIsReady.mockReturnValue(false);
  mockGetCurrentRoute.mockReturnValue({ name: 'TermsAcceptance' });
  placeDeepLinkQueue.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('keeps a place link queued while the container unmounts and retries when the new container is ready', async () => {
  const screen = render(<AppNavigator />);
  finishNavigationMount();
  act(() => {
    placeDeepLinkQueue.enqueueUrl(`nexa://place/${placeId}`);
  });
  const getCurrentRoute = jest.spyOn(navigationRef, 'getCurrentRoute');

  mockState.termsAcceptance.phase = 'accepted';
  mockState.worldModes.hydrated = false;
  await act(async () => { screen.rerender(<AppNavigator />); });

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

it('checks live readiness even after onReady has fired', async () => {
  const screen = render(<AppNavigator />);
  finishNavigationMount();
  mockGetCurrentRoute.mockClear();

  mockIsReady.mockReturnValue(false);
  mockState.termsAcceptance.phase = 'accepted';
  await act(async () => { screen.rerender(<AppNavigator />); });

  expect(mockGetCurrentRoute).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
});

it.each([
  [true, 'Main'],
  [false, 'ProfileCreation'],
] as const)('leaves TermsAcceptance after acceptance (profile complete: %s)', async (profileSetupComplete, destination) => {
  mockState.auth.profileSetupComplete = profileSetupComplete;
  const screen = render(<AppNavigator />);
  finishNavigationMount();
  expect(mockNavigate).not.toHaveBeenCalled();

  mockState.termsAcceptance.phase = 'accepted';
  await act(async () => { screen.rerender(<AppNavigator />); });

  expect(mockRootRoutes[0]).toBe(destination);
  if (!profileSetupComplete) expect(mockRootRoutes).toEqual(['ProfileCreation']);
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

it('in QA waits for owner profile verification, then registers only the mandatory walkthrough until completion', async () => {
  mockMandatoryWalkthrough = true;
  mockState.termsAcceptance.phase = 'accepted';
  mockState.auth.profileSetupComplete = false;
  const screen = render(<AppNavigator />);
  expect(screen.getByText('Loading your NEXUS profile')).toBeTruthy();
  await waitFor(() => expect(mockRootRoutes).toEqual(['ProfileCreation']));
  expect(mockRootRoutes).not.toContain('Main');
  mockState.auth.profileSetupComplete = true;
  screen.rerender(<AppNavigator />);
  expect(mockRootRoutes).toContain('Main');
});

it('uses one setup page after explicit Terms, then prioritizes Main over a pending world', async () => {
  mockState.auth.profileSetupComplete = false;
  mockState.worldModes.firstRunPending = true;
  const screen = render(<AppNavigator />);
  expect(mockRootRoutes).not.toContain('ProfileCreation');
  mockState.termsAcceptance.phase = 'accepted';
  await act(async () => { screen.rerender(<AppNavigator />); });
  expect(mockCondensed).toBe(true);
  mockState.auth.profileSetupComplete = true;
  screen.rerender(<AppNavigator />);
  expect(mockRootRoutes[0]).toBe('Main');
});

it('keeps both personalization pages when checks are automatic', async () => {
  mockState.auth.profileSetupComplete = false;
  mockState.termsAcceptance.phase = 'accepted';
  render(<AppNavigator />);
  await waitFor(() => expect(mockCondensed).toBe(false));
  expect(mockRootRoutes).toEqual(['ProfileCreation']);
});

it('keeps required age and Terms in one restricted route before the last setup page', async () => {
  mockState.auth.profileSetupComplete = false;
  mockState.ageEligibility.phase = 'required';
  const screen = render(<AppNavigator />);
  expect(mockRootRoutes).toEqual(['AgeEligibility']);
  mockState.ageEligibility.phase = 'eligible';
  screen.rerender(<AppNavigator />);
  expect(mockRootRoutes).toEqual(['AgeEligibility']);
  mockState.termsAcceptance.phase = 'accepted';
  await act(async () => { screen.rerender(<AppNavigator />); });
  expect(mockRootRoutes[0]).toBe('ProfileCreation');
  expect(mockCondensed).toBe(true);
});

it('offers only restricted browsing after deferral without requiring personalization', () => {
  mockState.auth.profileSetupComplete = false;
  mockState.termsAcceptance.deferredForSession = true;
  render(<AppNavigator />);
  expect(mockRootRoutes[0]).toBe('Main');
  expect(mockRootRoutes).not.toContain('ProfileCreation');
});

it('rechecks the same QA owner after eligibility is interrupted and blocks a mismatched response', async () => {
  mockMandatoryWalkthrough = true;
  mockState.termsAcceptance.phase = 'accepted';
  const screen = render(<AppNavigator />);
  await waitFor(() => expect(mockRootRoutes).toContain('Main'));
  mockState.ageEligibility.phase = 'required';
  screen.rerender(<AppNavigator />);
  expect(mockRootRoutes).toEqual(['AgeEligibility']);
  mockDispatch.mockImplementation(() => ({ unwrap: () => Promise.resolve({ id: 'another-owner' }) }));
  mockState.ageEligibility.phase = 'eligible';
  screen.rerender(<AppNavigator />);
  expect(screen.getByText('Loading your NEXUS profile')).toBeTruthy();
  await screen.findByText('Could not verify your profile.');
  expect(mockRootRoutes).not.toContain('Main');
});

it('rechecks a new session for the same owner and allows retry after an incomplete response', async () => {
  mockState.termsAcceptance.phase = 'accepted';
  const screen = render(<AppNavigator />);
  await waitFor(() => expect(mockRootRoutes[0]).toBe('Main'));
  mockState.auth.sessionGeneration++;
  mockDispatch.mockImplementationOnce(() => ({ unwrap: () => Promise.resolve({ id: user.id }) }));
  screen.rerender(<AppNavigator />);
  await screen.findByText('Could not verify your profile.');
  expect(navigationRef.current).toBeNull();
  mockState.auth.profileSetupComplete = false;
  fireEvent.press(screen.getByText('Try again'));
  await waitFor(() => expect(mockRootRoutes).toEqual(['ProfileCreation']));
});

it('preserves the active lens on rerender but starts each session on Map', async () => {
  mockState.termsAcceptance.phase = 'accepted';
  const screen = render(<AppNavigator />);
  await waitFor(() => expect(mockRootRoutes[0]).toBe('Main'));
  nexaSpatialLensStore.set('experiences');
  screen.rerender(<AppNavigator />);
  expect(nexaSpatialLensStore.getSnapshot()).toBe('experiences');
  mockState.auth.sessionGeneration++;
  await act(async () => { screen.rerender(<AppNavigator />); });
  expect(nexaSpatialLensStore.getSnapshot()).toBe('map');
  expect(mockRootRoutes[0]).toBe('Main');
});
