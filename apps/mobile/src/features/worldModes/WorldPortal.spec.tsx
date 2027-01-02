import React from 'react';
import { Animated } from 'react-native';
import { render, fireEvent } from '@testing-library/react-native';
import { NEXA_MAIN_TAB_ORDER } from '@/navigation/nexaTabIdentity';
import { WORLD_MODE_IDS } from './worldModes';
import { WorldPortal } from './WorldPortal';

let mockReduced = true;
jest.mock('@/motion/useNexaReducedMotion', () => ({ useNexaReducedMotion: () => mockReduced }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/theme', () => ({
  useAppTheme: () => ({ scheme: 'dark', colors: jest.requireActual('@/theme/colors').darkColors }),
}));

afterEach(() => { jest.restoreAllMocks(); mockReduced = true; });

it('keeps ten accessible choices on narrow and wide layouts without motion', () => {
  const timing = jest.spyOn(Animated, 'timing');
  const select = jest.fn();
  const screen = render(<WorldPortal id="noir" discovery="bazaar" disabled={false} onSelect={select} />);
  for (const width of [220, 340]) {
    fireEvent(screen.getByTestId('world-portal'), 'layout', { nativeEvent: { layout: { width } } });
    for (const id of WORLD_MODE_IDS) fireEvent.press(screen.getByTestId('orbit-' + id));
  }
  expect(select.mock.calls.map(([id]) => id)).toEqual([...WORLD_MODE_IDS, ...WORLD_MODE_IDS]);
  expect(timing).not.toHaveBeenCalled();
});

it('previews all five tabs locally and respects the saved discovery choice', () => {
  const select = jest.fn();
  const screen = render(<WorldPortal id="noir" discovery="bazaar" disabled={false} onSelect={select} />);
  expect(screen.getByText('Search listings')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Preview Dusk'));
  expect(screen.getByLabelText('Preview Dusk').props.accessibilityState.selected).toBe(true);
  expect(screen.getByText('Catch up with friends')).toBeTruthy();
  for (const name of NEXA_MAIN_TAB_ORDER) {
    fireEvent.press(screen.getByLabelText('Preview ' + name));
    expect(screen.getByText(name)).toBeTruthy();
  }
  expect(select).not.toHaveBeenCalled();
  expect(screen.getByText('Discovery · Bazaar')).toBeTruthy();
});

it('rotates by one step across the wrap boundary and locks choices while saving', () => {
  mockReduced = false;
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
  const select = jest.fn();
  const screen = render(<WorldPortal id="nexus" discovery={null} disabled={false} onSelect={select} />);
  fireEvent(screen.getByTestId('world-portal'), 'layout', { nativeEvent: { layout: { width: 320 } } });
  screen.rerender(<WorldPortal id={WORLD_MODE_IDS[9]} discovery={null} disabled onSelect={select} />);
  expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: -36 }));
  fireEvent.press(screen.getByTestId('orbit-noir'));
  expect(select).not.toHaveBeenCalled();
});
