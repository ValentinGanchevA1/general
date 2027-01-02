import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { WORLD_MODE_IDS } from './worldModes';
import { WorldModesScreen } from './WorldModesScreen';

const mockDispatch = jest.fn();
const mockState = {
  auth: { user: { id: 'a' } },
  profile: { profile: { id: 'a', goals: ['explore'], interests: ['travel'] } },
  worldFusion: { ownerId: 'a', hydrated: true, discoveryWorld: null },
  worldModes: { ownerId: 'a', selectedId: 'nexus', hydrated: true, saving: false, error: null },
};
jest.mock('@/hooks/redux', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (select: (state: typeof mockState) => unknown) => select(mockState),
}));
const mockBack = jest.fn();
const mockNavigation = { goBack: mockBack, isFocused: () => true };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('./worldModesSlice', () => ({
  clearWorldModeError: () => ({ type: 'worldModes/clearWorldModeError' }),
  activateWorldMode: (payload: unknown) => ({ type: 'save', payload }),
}));
jest.mock('./NexaWorldPortalTransition', () => ({ NexaWorldPortalTransition: 'PortalTransition' }));

beforeEach(() => {
  mockDispatch.mockReset();
  mockState.auth.user.id = 'a';
});
jest.mock('@/components/ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/motion/useNexaReducedMotion', () => ({ useNexaReducedMotion: () => true }));
jest.mock('@/theme', () => ({
  ...jest.requireActual('@/theme'),
  useAppTheme: () => ({ scheme: 'dark', colors: jest.requireActual('@/theme/colors').darkColors }),
}));

it('shows ten illustrated choices and changes only the preview on a card press', () => {
  const screen = render(<WorldModesScreen />);
  const count = (id: string) => screen.getAllByTestId('world-art-' + id, { includeHiddenElements: true }).length;
  for (const id of WORLD_MODE_IDS) expect(count(id)).toBe(id === 'nexus' ? 2 : 1);
  fireEvent.press(screen.getByTestId('world-mode-sanctuary'));
  expect(count('sanctuary')).toBe(2);
  expect(count('nexus')).toBe(1);
  expect(screen.getByText('Activate Sanctuary')).toBeTruthy();
  expect(mockDispatch.mock.calls.map(([action]) => action.type)).toEqual(['worldModes/clearWorldModeError']);
});

function preview() {
  const screen = render(<WorldModesScreen />);
  fireEvent.press(screen.getByTestId('world-portal-toggle'));
  fireEvent.press(screen.getByTestId('orbit-bazaar'));
  return screen;
}

it('discards the preview without saving on cancel or account switch', () => {
  const screen = preview();
  expect(screen.getByText('Activate Bazaar')).toBeTruthy();
  fireEvent.press(screen.getByTestId('world-portal-toggle'));
  expect(screen.getByText('Current World')).toBeTruthy();
  fireEvent.press(screen.getByTestId('world-portal-toggle'));
  fireEvent.press(screen.getByTestId('orbit-noir'));
  mockState.auth.user.id = 'b';
  screen.rerender(<WorldModesScreen />);
  expect(screen.queryByTestId('world-portal')).toBeNull();
  expect(mockDispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'save' }));
});

it('keeps the portal on failure and enters the selected World only after a successful retry', async () => {
  const screen = preview();
  const unwrap = jest.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValueOnce(undefined);
  mockDispatch.mockReturnValue({ unwrap });
  await act(async () => { fireEvent.press(screen.getByTestId('world-mode-activate')); });
  expect(screen.getByText('Activate Bazaar')).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByTestId('world-mode-activate')); });
  expect(mockDispatch).toHaveBeenLastCalledWith({ type: 'save', payload: { userId: 'a', id: 'bazaar' } });
  expect(screen.queryByTestId('world-portal')).toBeNull();
  expect(screen.UNSAFE_getByProps({ worldId: 'bazaar' })).toBeTruthy();
});

it('keeps the first-run picker independent', () => {
  const screen = render(<WorldModesScreen onComplete={jest.fn()} />);
  expect(screen.queryByTestId('world-portal-toggle')).toBeNull();
  expect(screen.queryByLabelText('Adaptive Worlds')).toBeNull();
  expect(screen.getByTestId('world-selection-skip')).toBeTruthy();
});

it('suggests only after consent, clears on opt-out and previews without activation', () => {
  const screen = render(<WorldModesScreen />);
  const toggle = (value: boolean) => fireEvent(screen.getByLabelText('Adaptive Worlds'), 'valueChange', value);
  expect(screen.queryByText('Preview Pathfinder')).toBeNull();
  toggle(true);
  expect(screen.getByText('Suggested for Explore area + Travel')).toBeTruthy();
  fireEvent.press(screen.getByText('Unwind'));
  expect(screen.getByText('Preview Sanctuary')).toBeTruthy();
  toggle(false);
  expect(screen.queryByText('Unwind')).toBeNull();
  expect(screen.queryByText('Preview Sanctuary')).toBeNull();
  toggle(true);
  fireEvent.press(screen.getByText('Preview Pathfinder'));
  expect(screen.getByTestId('world-portal')).toBeTruthy();
  expect(screen.getByText('Activate Pathfinder')).toBeTruthy();
  fireEvent.press(screen.getByTestId('world-portal-toggle'));
  expect(screen.getByText('Current World')).toBeTruthy();
  expect(screen.queryByText('Preview Pathfinder')).toBeNull();
  expect(mockDispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'save' }));
});

it('drops consent on account change and ignores the previous profile', () => {
  const screen = render(<WorldModesScreen />);
  fireEvent(screen.getByLabelText('Adaptive Worlds'), 'valueChange', true);
  mockState.auth.user.id = 'b';
  mockState.worldModes.ownerId = 'b';
  screen.rerender(<WorldModesScreen />);
  expect(screen.queryByText('Preview Pathfinder')).toBeNull();
  fireEvent(screen.getByLabelText('Adaptive Worlds'), 'valueChange', true);
  expect(screen.getByText('Choose an activity for a suggestion.')).toBeTruthy();
  mockState.worldModes.ownerId = 'a';
});
