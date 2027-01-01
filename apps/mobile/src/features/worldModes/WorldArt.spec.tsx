import React from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { render } from '@testing-library/react-native';
import { LinearGradient, Path, Stop } from 'react-native-svg';

import { WORLD_MODE_IDS } from './worldModes';
import { worldArtwork } from './worldArtwork';
import { WorldBackdrop, WorldIcon } from './WorldArt';

let mockReduced = true;
let mockScheme = 'dark';
jest.mock('@/motion/useNexaReducedMotion', () => ({ useNexaReducedMotion: () => mockReduced }));
jest.mock('@/theme', () => ({
  useAppTheme: () => ({
    scheme: mockScheme,
    colors: jest.requireActual('@/theme/colors')[mockScheme + 'Colors'],
  }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

afterEach(() => {
  mockReduced = true;
  mockScheme = 'dark';
  jest.restoreAllMocks();
});

it('provides distinct artwork and installed icons for every World', () => {
  const glyphs = jest.requireActual('react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json');
  expect(Object.keys(worldArtwork).sort()).toEqual([...WORLD_MODE_IDS].sort());
  for (const key of ['icon', 'lines', 'highlight', 'ink'] as const) {
    expect(new Set(WORLD_MODE_IDS.map(id => worldArtwork[id][key])).size).toBe(10);
  }
  for (const id of WORLD_MODE_IDS) {
    expect(glyphs[worldArtwork[id].icon]).toBeGreaterThan(0);
  }
});

it('renders two independent gradient instances without adding touch or screen reader targets', () => {
  const screen = render(<View><WorldBackdrop id="noir" /><WorldBackdrop id="noir" compact /></View>);
  const ids = screen.UNSAFE_getAllByType(LinearGradient).map(node => node.props.id);
  expect(new Set(ids).size).toBe(2);
  expect(screen.UNSAFE_getAllByType(Path)).toHaveLength(4);
  for (const view of screen.getAllByTestId('world-art-noir', { includeHiddenElements: true })) {
    expect(view.props.pointerEvents).toBe('none');
    expect(view.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(view.props.accessibilityElementsHidden).toBe(true);
  }
});

it('uses theme colors for light surfaces and icons', () => {
  mockScheme = 'light';
  const colors = jest.requireActual('@/theme/colors').lightColors;
  const screen = render(<View><WorldBackdrop id="bazaar" /><WorldIcon id="bazaar" /></View>);
  expect(screen.UNSAFE_getAllByType(Stop)[0]?.props.stopColor).toBe(colors.surfaceSecondary);
  expect(screen.UNSAFE_getByType(WorldIcon).children[0]).toMatchObject({
    props: { name: 'storefront-outline', color: colors.textPrimary },
  });
});

it('replaces the motif immediately when motion is reduced', () => {
  const timing = jest.spyOn(Animated, 'timing');
  const screen = render(<WorldBackdrop id="architect" animated />);
  screen.rerender(<WorldBackdrop id="sanctuary" animated />);
  expect(screen.UNSAFE_getAllByType(Path)[0]?.props.d).toBe(worldArtwork.sanctuary.lines);
  expect(timing).not.toHaveBeenCalled();
});

it('cancels the old transition on a rapid switch or a change to reduced motion', () => {
  mockReduced = false;
  const stop = jest.fn();
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({ start: jest.fn(), stop, reset: jest.fn() });
  const screen = render(<WorldBackdrop id="pathfinder" animated />);
  screen.rerender(<WorldBackdrop id="nocturne" animated />);
  mockReduced = true;
  screen.rerender(<WorldBackdrop id="nocturne" animated />);
  expect(timing).toHaveBeenCalledTimes(2);
  expect(stop).toHaveBeenCalledTimes(2);
  expect(StyleSheet.flatten(screen.UNSAFE_getByType(Animated.View).props.style).opacity).toBe(1);
});
