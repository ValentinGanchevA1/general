import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { WORLD_MODE_IDS } from './worldModes';
import { WorldModesScreen } from './WorldModesScreen';

const mockDispatch = jest.fn();
const mockState = {
  auth: { user: { id: 'a' } },
  worldModes: { ownerId: 'a', selectedId: 'nexus', hydrated: true, saving: false, error: null },
};
jest.mock('@/hooks/redux', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (select: (state: typeof mockState) => unknown) => select(mockState),
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({}) }));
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
