import { configureStore } from '@reduxjs/toolkit';
import auth from '@/features/auth/authSlice';
import { getJson, patchJson } from '@/api/client';
import profile, { fetchProfile, updateProfile } from './profileSlice';

jest.mock('@/api/client', () => ({ getJson: jest.fn(), patchJson: jest.fn() }));

function signedInStore() {
  const store = configureStore({ reducer: { auth, profile } });
  store.dispatch({ type: 'auth/login/fulfilled', payload: { id: 'owner' }, meta: { sessionGeneration: 1 } });
  return store;
}

it('restores incomplete setup on login and opens access only after a confirmed save', async () => {
  const store = signedInStore();
  jest.mocked(getJson).mockResolvedValueOnce({ id: 'owner', profileComplete: false });
  await store.dispatch(fetchProfile()).unwrap();
  expect(getJson).toHaveBeenCalledWith('/users/me/profile', { sessionGeneration: 1 });
  expect(store.getState().auth.profileSetupComplete).toBe(false);
  jest.mocked(patchJson).mockResolvedValueOnce({ id: 'owner', profileComplete: true });
  await store.dispatch(updateProfile({ bio: '' })).unwrap();
  expect(patchJson).toHaveBeenCalledWith('/users/me/profile', { bio: '' }, { sessionGeneration: 1 });
  expect(store.getState().auth.profileSetupComplete).toBe(true);
});

it('rejects a response for another account before it reaches either reducer', async () => {
  const store = signedInStore();
  jest.mocked(getJson).mockResolvedValueOnce({ id: 'other', profileComplete: false });
  expect(fetchProfile.rejected.match(await store.dispatch(fetchProfile()))).toBe(true);
  expect(store.getState().profile.profile).toBeNull();
  expect(store.getState().auth.profileSetupComplete).toBe(true);
});

it('ignores a previous session response even for the same owner', async () => {
  const store = signedInStore();
  jest.mocked(getJson).mockResolvedValueOnce({ id: 'owner', profileComplete: false });
  const pending = store.dispatch(fetchProfile());
  store.dispatch({ type: 'auth/sessionEnded' });
  store.dispatch({ type: 'auth/login/fulfilled', payload: { id: 'owner' }, meta: { sessionGeneration: 2 } });
  expect(fetchProfile.rejected.match(await pending)).toBe(true);
  expect(store.getState().profile).toMatchObject({ profile: null, error: null, loading: false });
  expect(store.getState().auth.profileSetupComplete).toBe(true);
});
