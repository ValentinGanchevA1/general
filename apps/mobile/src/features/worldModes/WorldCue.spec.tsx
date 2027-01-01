import React from 'react';
import { Animated, StyleSheet, Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import type { WorldModeId } from './worldModes';
import { WorldCue } from './WorldCue';

const mockNavigate = jest.fn();
let mockReduced = true;
let mockScheme = 'dark';
const mockState = {
  auth: { user: { id: 'a' } },
  worldModes: { ownerId: 'a', hydrated: true, selectedId: 'pathfinder' as WorldModeId },
  worldFusion: { ownerId: 'a', hydrated: true, discoveryWorld: null as WorldModeId | null },
};

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@/motion/useNexaReducedMotion', () => ({ useNexaReducedMotion: () => mockReduced }));
jest.mock('@/theme', () => ({
  useAppTheme: () => ({
    scheme: mockScheme,
    colors: jest.requireActual('@/theme/colors')[mockScheme + 'Colors'],
  }),
}));
jest.mock('@/hooks/redux', () => ({
  useAppSelector: (select: (state: typeof mockState) => unknown) => select(mockState),
}));

beforeEach(() => {
  mockNavigate.mockClear();
  mockState.auth.user.id = 'a';
  mockState.worldModes.selectedId = 'pathfinder';
  mockState.worldFusion.discoveryWorld = null;
  mockScheme = 'dark';
  mockReduced = true;
});

afterEach(() => { jest.restoreAllMocks(); });

it('restores the original content for Nexus or a different account', () => {
  const cue = <WorldCue surface="Connections"><Text>Original</Text></WorldCue>;
  mockState.worldModes.selectedId = 'nexus';
  const screen = render(cue);
  expect(screen.getByText('Original')).toBeTruthy();
  mockState.worldFusion.discoveryWorld = 'diplomat';
  screen.rerender(<WorldCue surface="Connections" />);
  expect(screen.getByText('Nexus + Diplomat')).toBeTruthy();
  mockState.auth.user.id = 'b';
  screen.rerender(cue);
  expect(screen.queryByText('Nexus + Diplomat')).toBeNull();
  expect(screen.getByText('Original')).toBeTruthy();
});

it('uses the secondary World only for suggestions and navigates only on press', () => {
  mockState.worldFusion.discoveryWorld = 'bazaar';
  const screen = render(<WorldCue surface="Pulse" />);
  expect(screen.getByText('Pathfinder + Bazaar')).toBeTruthy();
  expect(mockNavigate).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Browse the marketplace'));
  expect(mockNavigate).toHaveBeenCalledWith('Commerce', { screen: 'Marketplace' });
});

it.each([
  ['Identity', 'Customize World Fusion', 'Account', 'WorldFusion'],
  ['Discover', 'Revisit saved places', 'Account', 'SavedPlaces'],
  ['Connections', 'View your friends', 'Social', 'FriendsList'],
] as const)('opens the intended destination from %s', (surface, label, stack, name) => {
  const screen = render(<WorldCue surface={surface} />);
  fireEvent.press(screen.getByText(label));
  expect(mockNavigate).toHaveBeenCalledWith(stack, { screen: name });
});

it('respects light theme and reduced motion', () => {
  mockScheme = 'light';
  const timing = jest.spyOn(Animated, 'timing');
  const screen = render(<WorldCue surface="Pulse" />);
  const colors = jest.requireActual('@/theme/colors').lightColors;
  expect(StyleSheet.flatten(screen.getByText('Pathfinder').props.style).color).toBe(colors.textPrimary);
  expect(timing).not.toHaveBeenCalled();
});

it('stops the previous animation when the World changes', () => {
  mockReduced = false;
  const stop = jest.fn();
  jest.spyOn(Animated, 'timing').mockReturnValue({ start: jest.fn(), stop, reset: jest.fn() });
  const screen = render(<WorldCue surface="Pulse" />);
  mockState.worldModes.selectedId = 'vanguard';
  screen.rerender(<WorldCue surface="Pulse" />);
  expect(stop).toHaveBeenCalled();
  expect(screen.getByText('Explore challenges')).toBeTruthy();
});
