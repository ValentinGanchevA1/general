import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

import type { WorldModeId } from '@/features/worldModes/worldModes';
import { MapWorldSelector } from './MapWorldSelector';

const mockState = {
  auth: { user: { id: 'user-1' } },
  worldFusion: { ownerId: 'user-1', hydrated: true, discoveryWorld: null as WorldModeId | null },
  worldModes: {
    selectedId: 'pathfinder' as WorldModeId,
    ownerId: 'user-1',
    hydrated: true,
    saving: false,
    error: null as string | null,
  },
};
const mockDispatch = jest.fn();

jest.mock('@/hooks/redux', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: typeof mockState) => unknown) => selector(mockState),
}));

jest.mock('@/features/worldModes/worldModesSlice', () => ({
  activateWorldMode: jest.fn((value: { userId: string; id: WorldModeId }) => ({
    type: 'worldModes/activate',
    payload: value,
  })),
  clearWorldModeError: jest.fn(() => ({ type: 'worldModes/clearError' })),
}));

jest.mock('@/theme', () => {
  const actual = jest.requireActual('@/theme');
  return {
    ...actual,
    useAppTheme: () => ({
      colors: jest.requireActual('@/theme/colors').darkColors,
    }),
  };
});
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

describe('MapWorldSelector context preview (W2-8)', () => {
  beforeEach(() => {
    mockState.worldModes.selectedId = 'pathfinder';
    mockState.auth.user.id = 'user-1';
    Object.assign(mockState.worldModes, { ownerId: 'user-1', hydrated: true, saving: false, error: null });
    mockState.worldFusion.discoveryWorld = null;
    mockDispatch.mockReset();
  });

  it('uses the saved discovery World for hints and keeps the appearance independent', () => {
    mockState.worldFusion.discoveryWorld = 'bazaar';
    const screen = render(<MapWorldSelector />);
    fireEvent.press(screen.getByTestId('map-world-selector-open'));
    expect(screen.getByText('Pathfinder appearance + Bazaar discovery')).toBeTruthy();
    expect(screen.getByTestId('world-art-pathfinder', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('world-art-bazaar', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('Local marketplace')).toBeTruthy();
    mockState.worldFusion.ownerId = 'user-2';
    screen.rerender(<MapWorldSelector />);
    expect(screen.getByText('Places & experiences')).toBeTruthy();
    mockState.worldFusion.ownerId = 'user-1';
  });

  it('opens Fusion from Map without saving a World', () => {
    const open = jest.fn();
    const screen = render(<MapWorldSelector onOpenFusion={open} />);
    fireEvent.press(screen.getByTestId('map-world-selector-open'));
    mockDispatch.mockClear();
    fireEvent.press(screen.getByText('Combine two Worlds'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(mockDispatch).not.toHaveBeenCalled();
    expect(screen.queryByTestId('map-world-context-preview')).toBeNull();
  });

  function previewBazaar() {
    const screen = render(<MapWorldSelector />);
    fireEvent.press(screen.getByTestId('map-world-selector-open'));
    mockDispatch.mockClear();
    fireEvent.press(screen.getByTestId('map-world-bazaar'));
    return screen;
  }

  it('previews locally and discards the draft on close', () => {
    const screen = previewBazaar();
    expect(screen.getByText('Local marketplace')).toBeTruthy();
    expect(mockDispatch).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('Close World selector'));
    fireEvent.press(screen.getByTestId('map-world-selector-open'));
    expect(screen.getByText('Places & experiences')).toBeTruthy();
    expect(screen.queryByText('Apply Bazaar')).toBeNull();
  });

  it('retains a failed draft and closes after a successful retry', async () => {
    const screen = previewBazaar();
    const unwrap = jest.fn().mockRejectedValueOnce(new Error('storage')).mockResolvedValueOnce(undefined);
    mockDispatch.mockReturnValue({ unwrap });
    await act(async () => { fireEvent.press(screen.getByText('Apply Bazaar')); });
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'worldModes/activate', payload: { userId: 'user-1', id: 'bazaar' },
    });
    await act(async () => { fireEvent.press(screen.getByText('Apply Bazaar')); });
    expect(unwrap).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('map-world-context-preview')).toBeNull();
  });

  it('drops the draft when the account changes', () => {
    const screen = previewBazaar();
    mockState.auth.user.id = 'user-2';
    screen.rerender(<MapWorldSelector />);
    expect(screen.queryByTestId('map-world-selector-open')).toBeNull();
    mockState.worldModes.ownerId = 'user-2';
    screen.rerender(<MapWorldSelector />);
    expect(screen.queryByText('Apply Bazaar')).toBeNull();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it('locks the pending choice during a save', () => {
    const screen = previewBazaar();
    mockState.worldModes.saving = true;
    screen.rerender(<MapWorldSelector />);
    fireEvent.press(screen.getByTestId('map-world-nexus'));
    fireEvent.press(screen.getByText(/Saving/));
    expect(screen.getByText('Local marketplace')).toBeTruthy();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it('shows Pathfinder focus and action suggestions without making them controls', () => {
    const screen = render(<MapWorldSelector />);
    fireEvent.press(screen.getByTestId('map-world-selector-open'));

    expect(screen.getByTestId('map-world-context-preview')).toBeTruthy();
    expect(screen.getByText('Places & experiences')).toBeTruthy();
    expect(screen.getByText('Suggested lens: Experiences')).toBeTruthy();
    expect(screen.getByText('places · routes · saved destinations')).toBeTruthy();
    expect(screen.getByText('Suggested actions: Save destination · Explore experience')).toBeTruthy();
    expect(screen.getByText(/suggestions only/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save destination' })).toBeNull();
  });

  it('updates the preview for Bazaar while keeping the suggested lens informational', () => {
    mockState.worldModes.selectedId = 'bazaar';
    const screen = render(<MapWorldSelector />);
    fireEvent.press(screen.getByTestId('map-world-selector-open'));

    expect(screen.getByText('Local marketplace')).toBeTruthy();
    expect(screen.getByText('Suggested lens: Opportunities')).toBeTruthy();
    expect(screen.getByText('Suggested actions: View listing')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View listing' })).toBeNull();
  });

  it('uses the shared-map fallback for Worlds without discovery presets', () => {
    mockState.worldModes.selectedId = 'nexus';
    const screen = render(<MapWorldSelector />);
    fireEvent.press(screen.getByTestId('map-world-selector-open'));

    expect(screen.getByText('Shared NEXUS map')).toBeTruthy();
    expect(screen.getByText('Use the shared map controls for discovery')).toBeTruthy();
  });
});
