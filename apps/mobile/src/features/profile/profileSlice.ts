import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';

import type { UserProfile, UpdateProfileRequest } from '@g88/shared';

import type { RootState } from '@/store';
import { getJson, patchJson, type SessionRequestConfig } from '@/api/client';
import { logout } from '@/features/auth/authSlice';
import { extractMessage } from '@/utils/extractMessage';

interface ProfileState {
  fetchId?: string;
  updateId?: string;
  profile: UserProfile | null;
  /** Initial / pull fetch only — never flipped by optimistic updates. */
  loading: boolean;
  /** true once the first fetch attempt has settled (success or failure). */
  initialized: boolean;
  /** In-flight PATCH /users/me/profile (optimistic UI may already show the change). */
  saving: boolean;
  error: string | null;
  /** Snapshot taken before an optimistic patch; restored on reject. */
  rollback: UserProfile | null;
}

const initialState: ProfileState = {
  profile: null,
  loading: false,
  initialized: false,
  saving: false,
  error: null,
  rollback: null,
};

/** Apply a partial update onto a profile for optimistic UI. */
function applyOptimistic(profile: UserProfile, req: UpdateProfileRequest): UserProfile {
  return {
    ...profile,
    ...(req.displayName !== undefined ? { displayName: req.displayName } : {}),
    ...(req.bio !== undefined ? { bio: req.bio } : {}),
    ...(req.occupation !== undefined ? { occupation: req.occupation } : {}),
    ...(req.showOccupation !== undefined ? { showOccupation: req.showOccupation } : {}),
    ...(req.avatarUrl !== undefined ? { avatarUrl: req.avatarUrl } : {}),
    ...(req.coverUrl !== undefined ? { coverUrl: req.coverUrl } : {}),
    ...(req.visibility !== undefined ? { visibility: req.visibility } : {}),
    ...(req.goals !== undefined ? { goals: req.goals } : {}),
    ...(req.interests !== undefined ? { interests: req.interests } : {}),
    ...(req.dateOfBirth !== undefined ? { dateOfBirth: req.dateOfBirth } : {}),
    ...(req.hometownCity !== undefined ? { hometownCity: req.hometownCity } : {}),
    ...(req.hometownCountry !== undefined ? { hometownCountry: req.hometownCountry } : {}),
    ...(req.showAge !== undefined ? { showAge: req.showAge } : {}),
    ...(req.showHometown !== undefined ? { showHometown: req.showHometown } : {}),
    ...(req.gender !== undefined ? { gender: req.gender } : {}),
    ...(req.genderSelfDescribe !== undefined
      ? { genderSelfDescribe: req.genderSelfDescribe }
      : {}),
    ...(req.sexualOrientation !== undefined
      ? { sexualOrientation: req.sexualOrientation }
      : {}),
    ...(req.orientationSelfDescribe !== undefined
      ? { orientationSelfDescribe: req.orientationSelfDescribe }
      : {}),
    ...(req.nationality !== undefined ? { nationality: req.nationality } : {}),
    ...(req.showGender !== undefined ? { showGender: req.showGender } : {}),
    ...(req.showOrientation !== undefined ? { showOrientation: req.showOrientation } : {}),
    ...(req.showNationality !== undefined ? { showNationality: req.showNationality } : {}),
    ...(req.openToDating !== undefined ? { openToDating: req.openToDating } : {}),
    ...(req.seekingGenders !== undefined ? { seekingGenders: req.seekingGenders } : {}),
    ...(req.friendsSeeOnlineStatus !== undefined
      ? { friendsSeeOnlineStatus: req.friendsSeeOnlineStatus }
      : {}),
  };
}

async function requestProfile(getState: () => unknown, patch?: UpdateProfileRequest): Promise<UserProfile> {
  const auth = () => (getState() as RootState).auth;
  const { user, sessionGeneration } = auth();
  if (!user || sessionGeneration == null) throw new Error('Sign in to access your profile');
  const config: SessionRequestConfig = { sessionGeneration };
  const path = '/users/me/profile';
  const profile = patch
    ? await patchJson<UpdateProfileRequest, UserProfile>(path, patch, config)
    : await getJson<UserProfile>(path, config);
  if (auth().sessionGeneration !== sessionGeneration || auth().user?.id !== user.id ||
      profile?.id !== user.id || typeof profile.profileComplete !== 'boolean') {
    throw new Error('Could not verify your profile');
  }
  return profile;
}

export const fetchProfile = createAsyncThunk('profile/fetch', async (_, { getState, rejectWithValue }) => {
  try {
    return await requestProfile(getState);
  } catch (e) {
    return rejectWithValue(extractMessage(e, 'Failed to load profile'));
  }
});

export const updateProfile = createAsyncThunk(
  'profile/update',
  async (req: UpdateProfileRequest, { getState, rejectWithValue }) => {
    try {
      return await requestProfile(getState, req);
    } catch (e) {
      return rejectWithValue(extractMessage(e, 'Failed to update profile'));
    }
  },
);

const profileSlice = createSlice({
  name: 'profile',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchProfile.pending, (state, action) => {
        state.fetchId = action.meta.requestId;
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchProfile.fulfilled, (state, action) => {
        if (state.fetchId !== action.meta.requestId) return;
        delete state.fetchId;
        state.loading = false;
        state.initialized = true;
        state.profile = action.payload;
      })
      .addCase(fetchProfile.rejected, (state, action) => {
        if (state.fetchId !== action.meta.requestId) return;
        delete state.fetchId;
        state.loading = false;
        state.initialized = true;
        state.error = action.payload as string;
      })

      // Optimistic: patch local profile immediately; do NOT set `loading` (avoids full-screen flash).
      .addCase(updateProfile.pending, (state, action) => {
        state.updateId = action.meta.requestId;
        state.saving = true;
        state.error = null;
        if (state.profile) {
          state.rollback = state.profile;
          state.profile = applyOptimistic(state.profile, action.meta.arg);
        }
      })
      .addCase(updateProfile.fulfilled, (state, action) => {
        if (state.updateId !== action.meta.requestId) return;
        delete state.updateId;
        state.saving = false;
        state.rollback = null;
        state.profile = action.payload;
      })
      .addCase(updateProfile.rejected, (state, action) => {
        if (state.updateId !== action.meta.requestId) return;
        delete state.updateId;
        state.saving = false;
        if (state.rollback) {
          state.profile = state.rollback;
          state.rollback = null;
        }
        state.error = action.payload as string;
      })

      .addCase('auth/sessionEnded', () => initialState)
      .addCase(logout.fulfilled, () => initialState)
      .addCase(logout.rejected, () => initialState);
  },
});

export default profileSlice.reducer;
