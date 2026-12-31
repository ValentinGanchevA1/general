import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { MandatoryWorldWalkthrough, ProfileCreationScreen } from './ProfileCreationScreen';
import { updateProfile } from '@/features/profile/profileSlice';
import { completeFirstRunWorldSelection, finishFirstRunWorldSelection } from '@/features/worldModes/worldModesSlice';

const mockDispatch = jest.fn(() => ({ unwrap: () => Promise.resolve({}) }));
const mockState = {
  auth: { user: { id: 'tester-a', displayName: 'Test Person' } },
  profile: { profile: { id: 'tester-a', displayName: 'Test Person', dateOfBirth: '1990-01-01', visibility: 'private' } },
  worldModes: { ownerId: 'tester-a', hydrated: true, firstRunPending: true },
};
jest.mock('@/hooks/redux', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (value: typeof mockState) => unknown) => selector(mockState),
}));
jest.mock('@/features/profile/profileSlice', () => ({
  fetchProfile: jest.fn(), updateProfile: jest.fn((payload) => ({ type: 'profile/update', payload })),
}));
jest.mock('@/features/auth/authSlice', () => ({ logout: jest.fn(() => ({ type: 'auth/logout' })) }));
jest.mock('@/features/worldModes/worldModesSlice', () => ({
  activateWorldMode: jest.fn((payload) => ({ type: 'world/activate', payload })),
  completeFirstRunWorldSelection: jest.fn((payload) => ({ type: 'world/complete', payload })),
  finishFirstRunWorldSelection: jest.fn(() => ({ type: 'world/finish' })),
}));
jest.mock('@/features/profile/photos', () => ({ pickAndUploadPhoto: jest.fn() }));
jest.mock('@/components/Profile/ProfileOriginFields', () => ({
  BirthDateField: () => null,
  CityAutocompleteField: () => null,
}));
jest.mock('react-native-linear-gradient', () => 'LinearGradient');
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 12, left: 0, right: 0 }),
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

beforeEach(() => jest.clearAllMocks());

it('groups the QA sections into two screens and commits only after the inline summary', async () => {
  const view = render(<MandatoryWorldWalkthrough />);
  const next = () => fireEvent.press(view.getByTestId('walkthrough-continue'));
  expect(view.getByText('Tell us about yourself.')).toBeTruthy();
  next();
  expect(view.getByText('What are you into?')).toBeTruthy();
  expect(view.getByTestId('walkthrough-continue').props.accessibilityState.disabled).toBe(true);
  for (const interest of ['Travel', 'Music', 'AI']) fireEvent.press(view.getByLabelText(interest));
  expect(view.getByText('Why are you here?')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Local events'));
  expect(view.getByText('How would you describe yourself?')).toBeTruthy();
  fireEvent.press(view.getByTestId('identity-label-curious'));
  expect(view.getByText('Choose your starting world.')).toBeTruthy();
  expect(view.getByTestId('walkthrough-continue').props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByTestId('walkthrough-world-sanctuary'));
  expect(view.getByText('Review your choices')).toBeTruthy();
  expect(view.getAllByText('Curious')).toHaveLength(2);
  expect(updateProfile).not.toHaveBeenCalled();
  next();
  await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1));
  expect(completeFirstRunWorldSelection).toHaveBeenCalledWith({ userId: 'tester-a', id: 'sanctuary' });
  expect(finishFirstRunWorldSelection).toHaveBeenCalledTimes(1);
  expect(updateProfile).toHaveBeenCalledWith(expect.objectContaining({
    displayName: 'Test Person', bio: '', interests: ['travel', 'music', 'ai'], goals: ['events'], visibility: 'private',
  }));
  expect(updateProfile).not.toHaveBeenCalledWith(expect.objectContaining({ labels: expect.anything() }));
}, 15_000);

it('retains choices across two personalization screens and saves only on confirmation', () => {
  const view = render(<ProfileCreationScreen />);
  expect(view.getByLabelText('Profile setup step 2 of 3')).toBeTruthy();
  fireEvent.press(view.getByText('Continue'));
  expect(view.getByLabelText('Profile setup step 3 of 3')).toBeTruthy();
  for (const interest of ['Travel', 'Music']) fireEvent.press(view.getByLabelText(interest));
  fireEvent.press(view.getByText('Enter NEXUS'));
  expect(updateProfile).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('AI'));
  fireEvent.press(view.getByText('Back'));
  fireEvent.press(view.getByText('Private browsing'));
  fireEvent.press(view.getByText('Continue'));
  expect(view.getByLabelText('Travel').props.accessibilityState.selected).toBe(true);
  fireEvent.press(view.getByLabelText('Local events'));
  fireEvent.press(view.getByText('Enter NEXUS'));
  expect(updateProfile).toHaveBeenCalledWith(expect.objectContaining({
    dateOfBirth: '1990-01-01', visibility: 'private', goals: ['events'], interests: ['travel', 'music', 'ai'],
  }));
});

it('uses a single remaining screen after an account check without dropping requirements', () => {
  const view = render(<ProfileCreationScreen condensed />);
  expect(view.getByLabelText('Profile setup step 3 of 3')).toBeTruthy();
  expect(view.queryByText('Continue')).toBeNull();
  fireEvent.press(view.getByText('Private browsing'));
  fireEvent.press(view.getByLabelText('Local events'));
  fireEvent.press(view.getByText('Enter NEXUS'));
  expect(updateProfile).not.toHaveBeenCalled();
  for (const interest of ['Travel', 'Music', 'AI']) fireEvent.press(view.getByLabelText(interest));
  fireEvent.press(view.getByText('Enter NEXUS'));
  fireEvent.press(view.getByText('Enter NEXUS'));
  expect(updateProfile).toHaveBeenCalledTimes(1);
});

it('keeps the QA world decision on the same page after explicit checks', () => {
  const view = render(<MandatoryWorldWalkthrough condensed />);
  expect(view.getByLabelText('Personalization step 3 of 3')).toBeTruthy();
  expect(view.getByText('Tell us about yourself.')).toBeTruthy();
  expect(view.getByTestId('walkthrough-world-sanctuary')).toBeTruthy();
  fireEvent.press(view.getByTestId('walkthrough-continue'));
  expect(updateProfile).not.toHaveBeenCalled();
});

it.each([true, false])('allows leaving setup without saving (condensed: %s)', (condensed) => {
  const view = render(<ProfileCreationScreen condensed={condensed} />);
  fireEvent.press(view.getByText('Sign out'));
  expect(mockDispatch).toHaveBeenCalledWith({ type: 'auth/logout' });
  expect(updateProfile).not.toHaveBeenCalled();
});

it('guides the user to the next missing section without submitting or changing steps', () => {
  const view = render(<ProfileCreationScreen condensed />);
  fireEvent.press(view.getByLabelText('Choose at least three interests'));
  fireEvent.press(view.getByLabelText('Travel'));
  expect(view.getByLabelText('Choose 2 more interests')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Music'));
  expect(view.getByLabelText('Choose one more interest')).toBeTruthy();
  fireEvent.press(view.getByLabelText('AI'));
  fireEvent.press(view.getByLabelText('Choose at least one goal'));
  fireEvent.press(view.getByLabelText('Local events'));
  expect(view.queryByLabelText('Choose at least one goal')).toBeNull();
  expect(view.getByLabelText('Profile setup step 3 of 3')).toBeTruthy();
  expect(updateProfile).not.toHaveBeenCalled();
});
