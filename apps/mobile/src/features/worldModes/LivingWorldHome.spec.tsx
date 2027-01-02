import React from 'react';
import { Animated } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { LivingWorldHome } from './LivingWorldHome';

const mockNavigate = jest.fn();
let mockReduced = true;
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('@/navigation/openRootScreen', () => ({ openRootScreen: jest.fn() }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@/motion/useNexaReducedMotion', () => ({ useNexaReducedMotion: () => mockReduced }));
jest.mock('@/theme', () => ({
  useAppTheme: () => ({ scheme: 'dark', colors: jest.requireActual('@/theme/colors').darkColors }),
}));

afterEach(() => {
  jest.restoreAllMocks();
  mockReduced = true;
  mockNavigate.mockClear();
});

it('keeps the home passive until tapped and honors reduced motion', () => {
  const dismiss = jest.fn();
  const loop = jest.spyOn(Animated, 'loop');
  const screen = render(<LivingWorldHome id="pathfinder" phase="Dawn" top={8} height={62} running onDismiss={dismiss} />);
  expect(screen.getByText('Pathfinder · Dawn')).toBeTruthy();
  expect(loop).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Revisit saved places'));
  expect(mockNavigate).toHaveBeenCalledWith('Account', { screen: 'SavedPlaces' });
  fireEvent.press(screen.getByLabelText('Hide World welcome'));
  expect(dismiss).toHaveBeenCalledTimes(1);
});

it('stops the atmospheric loop when the map loses focus', () => {
  mockReduced = false;
  const stop = jest.fn();
  jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop, reset: jest.fn() });
  const props = { id: 'noir', phase: 'Night', top: 8, height: 62, onDismiss: jest.fn() } as const;
  const screen = render(<LivingWorldHome {...props} running />);
  screen.rerender(<LivingWorldHome {...props} running={false} />);
  expect(stop).toHaveBeenCalledTimes(1);
});
