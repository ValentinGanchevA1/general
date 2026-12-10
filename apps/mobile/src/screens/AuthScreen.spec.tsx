import React from 'react';
import { Linking } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { clearError, login, loginWithGoogle, register } from '@/features/auth/authSlice';
import { PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL } from '@/constants/app';
import { AuthScreen } from './AuthScreen';

jest.mock('./PasswordRecoveryScreen', () => ({ PasswordRecoveryScreen: 'PasswordRecoveryScreen' }));
jest.mock('@/components/Profile/ProfileOriginFields', () => ({ BirthDateField: 'BirthDateField' }));

const mockDispatch = jest.fn();
let mockAuth = { loading: false, error: null as string | null };
jest.mock('@/hooks/redux', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: () => mockAuth,
}));
jest.mock('@/features/auth/authSlice', () => ({
  clearError: jest.fn(() => ({ type: 'auth/clearError' })),
  login: jest.fn(() => ({ type: 'auth/login' })),
  loginWithGoogle: jest.fn(() => ({ type: 'auth/google' })),
  register: Object.assign(jest.fn(() => ({ type: 'auth/register' })), {
    fulfilled: { match: () => false },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));
jest.mock('react-native-linear-gradient', () => 'LinearGradient');
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = { loading: false, error: null };
});

it('validates locally then submits trimmed email and the unchanged password', () => {
  const screen = render(<AuthScreen />);
  fireEvent.press(screen.getByLabelText('Sign in'));
  expect(screen.getByText('Email is required')).toBeTruthy();
  expect(login).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('Email'), ' person@example.com ');
  fireEvent.changeText(screen.getByLabelText('Password'), ' correct horse ');
  fireEvent.press(screen.getByLabelText('Sign in'));
  expect(login).toHaveBeenCalledWith({ email: 'person@example.com', password: ' correct horse ' });
  expect(mockDispatch).toHaveBeenCalled();
});

it('toggles password visibility and restores hidden state when changing mode', () => {
  const screen = render(<AuthScreen />);
  expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
  fireEvent.press(screen.getByLabelText('Show password'));
  expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(false);
  fireEvent.press(screen.getByText('Create account'));
  expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
  expect(screen.getByLabelText('Password').props.autoComplete).toBe('new-password');
  expect(screen.getByLabelText('Display name')).toBeTruthy();
});

it('requires DOB before email signup and submits the typed 18+ registration payload', () => {
  const screen = render(<AuthScreen />);
  fireEvent.press(screen.getByText('Create account'));
  fireEvent.press(screen.getByLabelText('Create account'));
  expect(screen.getByText('Display name is required')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Display name'), ' Person ');
  fireEvent.changeText(screen.getByLabelText('Email'), 'person@example.com');
  fireEvent.changeText(screen.getByLabelText('Password'), 'password123');
  fireEvent.changeText(screen.getByLabelText('Confirm password'), 'password123');
  fireEvent.press(screen.getByLabelText('I acknowledge the Terms of Service and Privacy Policy'));
  fireEvent.press(screen.getByLabelText('Create account'));
  expect(screen.UNSAFE_getByType('BirthDateField' as unknown as React.ComponentType).props.error)
    .toBe('Choose your date of birth');
  expect(register).not.toHaveBeenCalled();

  const picker = () => screen.UNSAFE_getByType('BirthDateField' as unknown as React.ComponentType);
  fireEvent(picker(), 'change', '2015-01-01');
  fireEvent.press(screen.getByLabelText('Create account'));
  expect(picker().props.error).toBe('You must be at least 18 years old');
  expect(register).not.toHaveBeenCalled();

  fireEvent(picker(), 'change', '2000-01-01');
  fireEvent.press(screen.getByLabelText('Create account'));
  expect(register).toHaveBeenCalledTimes(1);
  expect(register).toHaveBeenCalledWith({
    email: 'person@example.com',
    password: 'password123',
    displayName: 'Person',
    dateOfBirth: '2000-01-01',
  });
});

it('blocks email signup without matching confirmation or local legal acknowledgement', () => {
  const screen = render(<AuthScreen />);
  fireEvent.press(screen.getByText('Create account'));
  fireEvent.changeText(screen.getByLabelText('Display name'), 'Person');
  fireEvent.changeText(screen.getByLabelText('Email'), 'person@example.com');
  fireEvent.changeText(screen.getByLabelText('Password'), 'password123');
  fireEvent(screen.UNSAFE_getByType('BirthDateField' as unknown as React.ComponentType), 'change', '2000-01-01');
  const submit = () => fireEvent.press(screen.getByLabelText('Create account'));
  const consent = () => screen.getByLabelText('I acknowledge the Terms of Service and Privacy Policy');

  submit();
  expect(screen.getByText('Confirm your password')).toBeTruthy();
  expect(screen.getByText('Acknowledge the Terms of Service and Privacy Policy to continue.')).toBeTruthy();
  expect(register).not.toHaveBeenCalled();

  fireEvent.changeText(screen.getByLabelText('Confirm password'), 'different123');
  fireEvent.press(consent());
  submit();
  expect(screen.getByText('Passwords do not match.')).toBeTruthy();
  expect(register).not.toHaveBeenCalled();

  fireEvent.changeText(screen.getByLabelText('Confirm password'), 'password123');
  fireEvent.press(consent());
  fireEvent(screen.getByLabelText('Confirm password'), 'submitEditing');
  expect(register).not.toHaveBeenCalled();

  fireEvent.press(consent());
  submit();
  expect(register).toHaveBeenCalledTimes(1);
  expect(register).toHaveBeenCalledWith({
    email: 'person@example.com',
    password: 'password123',
    displayName: 'Person',
    dateOfBirth: '2000-01-01',
  });
});

it('preserves every registration validation error while keeping legacy login nonempty-only', () => {
  const screen = render(<AuthScreen />);
  fireEvent.press(screen.getByText('Create account'));
  fireEvent.changeText(screen.getByLabelText('Display name'), ' A ');
  fireEvent.changeText(screen.getByLabelText('Email'), 'invalid');
  fireEvent.changeText(screen.getByLabelText('Password'), 'short');
  fireEvent.changeText(screen.getByLabelText('Confirm password'), 'different');
  fireEvent(screen.UNSAFE_getByType('BirthDateField' as unknown as React.ComponentType), 'change', '2015-01-01');
  fireEvent.press(screen.getByLabelText('Create account'));
  expect(screen.getByText('Enter a valid email address')).toBeTruthy();
  expect(screen.getByText('Use at least 8 characters and no more than 72 UTF-8 bytes.')).toBeTruthy();
  expect(screen.getByText('Passwords do not match.')).toBeTruthy();
  expect(screen.getByText('Display name must be at least 2 characters')).toBeTruthy();
  expect(screen.UNSAFE_getByType('BirthDateField' as unknown as React.ComponentType).props.error)
    .toBe('You must be at least 18 years old');
  expect(screen.getByText('Acknowledge the Terms of Service and Privacy Policy to continue.')).toBeTruthy();
  expect(register).not.toHaveBeenCalled();

  fireEvent.press(screen.getByText('Sign in'));
  fireEvent.changeText(screen.getByLabelText('Email'), 'person@example.com');
  fireEvent.changeText(screen.getByLabelText('Password'), 'x');
  fireEvent.press(screen.getByLabelText('Sign in'));
  expect(login).toHaveBeenCalledWith({ email: 'person@example.com', password: 'x' });
});

it('clears stale errors before Google sign-in and displays server errors', () => {
  mockAuth.error = 'Unable to sign in';
  const screen = render(<AuthScreen />);
  expect(screen.getByText('Unable to sign in')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Continue with Google'));
  expect(clearError).toHaveBeenCalled();
  expect(loginWithGoogle).toHaveBeenCalledTimes(1);
});

it('blocks button and keyboard submission while authentication is pending', () => {
  mockAuth.loading = true;
  const screen = render(<AuthScreen />);
  fireEvent.changeText(screen.getByLabelText('Email'), 'person@example.com');
  fireEvent.changeText(screen.getByLabelText('Password'), 'password123');
  fireEvent.press(screen.getByLabelText('Sign in'));
  fireEvent.press(screen.getByLabelText('Continue with Google'));
  fireEvent(screen.getByLabelText('Password'), 'submitEditing');
  expect(login).not.toHaveBeenCalled();
  expect(loginWithGoogle).not.toHaveBeenCalled();
});

it('opens configured legal links and enters password recovery', () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const screen = render(<AuthScreen />);
  fireEvent.press(screen.getByText('Terms of Service'));
  expect(openURL).toHaveBeenCalledWith(TERMS_OF_SERVICE_URL);
  fireEvent.press(screen.getByText('Privacy Policy'));
  expect(openURL).toHaveBeenCalledWith(PRIVACY_POLICY_URL);
  fireEvent.press(screen.getByLabelText('Forgot password?'));
  expect(screen.UNSAFE_getByType('PasswordRecoveryScreen' as unknown as React.ComponentType).props.initialEmail).toBe('');
  openURL.mockRestore();
});
