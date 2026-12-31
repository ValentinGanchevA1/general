import { createAsyncThunk, createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { GoogleSignin, isSuccessResponse } from '@react-native-google-signin/google-signin';
import * as Sentry from '@sentry/react-native';

import type {
  ApiError,
  AuthenticatedUser,
  DeleteAccountRequest,
  LoginResponse,
  RegisterRequest,
  UserProfile,
} from '@g88/shared';

import { api, getJson, postJson } from '@/api/client';
import { Config } from '@/config';
import { hasGoogleWebClientId } from '@/features/auth/googleOAuthAvailability';
import { tokenStore } from '@/api/tokenStore';
import { resetRankBaseline } from '@/features/gamification/rankBaseline';
import { resetInboxSeen } from '@/features/interactions/inboxSeen';
import { unregisterPushToken } from '@/lib/pushNotifications';
import { disconnectSocket } from '@/realtime/useSocket';
import { extractMessage } from '@/utils/extractMessage';
import { WORLD_MODES_ENABLED } from '@/features/worldModes/worldModes';
import { markWorldSelectionPending } from '@/features/worldModes/worldModeStorage';

interface AuthState {
  user: AuthenticatedUser | null;
  /** Credential generation confirmed by the completed authentication action. */
  sessionGeneration: number | null;
  loading: boolean;
  /**
   * True only while the boot-time session restore is in flight. Kept separate
   * from `loading` (which login/register/google share) so the splash gate never
   * unmounts the AuthScreen mid-login and wipes typed input.
   */
  restoring: boolean;
  error: string | null;
  /** Derived from UserProfile.profileComplete (bio IS NOT NULL). False after register until profile is saved. */
  profileSetupComplete: boolean;
}

const initialState: AuthState = {
  user: null,
  sessionGeneration: null,
  loading: false,
  // Starts true: AppNavigator dispatches restoreSession unconditionally on mount,
  // so the cold-boot first frame shows the splash spinner, not an AuthScreen flash.
  restoring: true,
  error: null,
  profileSetupComplete: true,
};


type AuthCommitMeta = { fulfilledMeta: { sessionGeneration: number } };

export const login = createAsyncThunk<AuthenticatedUser, { email: string; password: string }, AuthCommitMeta>(
  'auth/login',
  async (args: { email: string; password: string }, { rejectWithValue, fulfillWithValue }) => {
    try {
      const res = await postJson<typeof args, LoginResponse>('/auth/login', args);
      const write = tokenStore.set(res.tokens);
      const sessionGeneration = tokenStore.getGeneration();
      await write;
      if (sessionGeneration !== tokenStore.getGeneration()) return rejectWithValue('Authentication session changed');
      Sentry.setUser({ id: res.user.id });
      return fulfillWithValue(res.user, { sessionGeneration });
    } catch (e: unknown) {
      return rejectWithValue(extractMessage(e, 'Login failed'));
    }
  },
);

export const register = createAsyncThunk<AuthenticatedUser, RegisterRequest, AuthCommitMeta>(
  'auth/register',
  async (
    args: RegisterRequest,
    { rejectWithValue, fulfillWithValue },
  ) => {
    try {
      const res = await postJson<typeof args, LoginResponse>('/auth/register', args);
      const write = tokenStore.set(res.tokens);
      const sessionGeneration = tokenStore.getGeneration();
      await write;
      if (WORLD_MODES_ENABLED) {
        try {
          await markWorldSelectionPending(res.user.id);
        } catch {
          // Fail open to the current NEXUS experience if local preference storage is unavailable.
        }
      }
      if (sessionGeneration !== tokenStore.getGeneration()) return rejectWithValue('Authentication session changed');
      Sentry.setUser({ id: res.user.id });
      return fulfillWithValue(res.user, { sessionGeneration });
    } catch (e: unknown) {
      return rejectWithValue(extractMessage(e, 'Registration failed'));
    }
  },
);

export const loginWithGoogle = createAsyncThunk<AuthenticatedUser, void, AuthCommitMeta>(
  'auth/loginWithGoogle',
  async (_, { rejectWithValue, fulfillWithValue }) => {
    try {
      if (!hasGoogleWebClientId(Config.GOOGLE_WEB_CLIENT_ID)) {
        return rejectWithValue('Google sign-in is not configured in this build. Use email sign-in.');
      }
      await GoogleSignin.hasPlayServices();
      const response = await GoogleSignin.signIn();
      if (!isSuccessResponse(response)) {
        return rejectWithValue('Google sign-in cancelled');
      }
      const idToken = response.data.idToken;
      if (!idToken) return rejectWithValue('No ID token returned from Google');
      const res = await postJson<{ idToken: string }, LoginResponse>('/auth/oauth/google', { idToken });
      const write = tokenStore.set(res.tokens);
      const sessionGeneration = tokenStore.getGeneration();
      await write;
      if (sessionGeneration !== tokenStore.getGeneration()) return rejectWithValue('Authentication session changed');
      Sentry.setUser({ id: res.user.id });
      return fulfillWithValue(res.user, { sessionGeneration });
    } catch (e: unknown) {
      return rejectWithValue(extractMessage(e, 'Google sign-in failed'));
    }
  },
);

export const logout = createAsyncThunk('auth/logout', async (_, { dispatch }) => {
  // Stop new push work and remove device tokens before revoking the refresh token.
  await unregisterPushToken();
  // Revoke the refresh token server-side.
  // If the network is down or the token is already expired, we still clear locally.
  const refreshToken = await tokenStore.getRefreshToken();
  if (refreshToken) {
    try {
      await api.post('/auth/logout', { refreshToken });
    } catch {
      // best-effort
    }
  }
  disconnectSocket();
  await tokenStore.clear();
  resetInboxSeen();
  resetRankBaseline();
  Sentry.setUser(null);
  // Broadcast after local teardown so module singletons + future listeners stay in sync
  // even when the network POST fails (logout.rejected still clears locally).
  dispatch({ type: 'auth/sessionEnded' });
});

/**
 * Permanently delete the account, then tear down the local session. On success
 * we clear locally exactly like logout (minus the `/auth/logout` POST, which
 * would 401 now that the account is gone). On failure (e.g. wrong password) we
 * surface the message and keep the session so the user can retry or cancel.
 */
export const deleteAccount = createAsyncThunk(
  'auth/deleteAccount',
  async (args: { password?: string }, { rejectWithValue, dispatch }) => {
    try {
      const body: DeleteAccountRequest = args.password
        ? { confirm: 'DELETE', password: args.password }
        : { confirm: 'DELETE' };
      await api.delete('/users/me', { data: body });
    } catch (e: unknown) {
      return rejectWithValue(extractMessage(e, 'Could not delete your account'));
    }
    await unregisterPushToken();
    disconnectSocket();
    await tokenStore.clear();
    resetInboxSeen();
    resetRankBaseline();
    Sentry.setUser(null);
    dispatch({ type: 'auth/sessionEnded' });
  },
);

export const restoreSession = createAsyncThunk<AuthenticatedUser | null, void, AuthCommitMeta>('auth/restore', async (_, { fulfillWithValue }) => {
  const sessionGeneration = tokenStore.getGeneration();
  const token = await tokenStore.getAccessToken();
  if (!token || sessionGeneration !== tokenStore.getGeneration()) return fulfillWithValue(null, { sessionGeneration });
  try {
    // Bound the boot-blocking check: if the network is slow/offline, fall through
    // to the Auth screen quickly instead of holding the splash gate for the full 15s.
    const config = { timeout: 8_000, sessionGeneration };
    const user = await getJson<AuthenticatedUser>('/auth/me', config);
    if (sessionGeneration !== tokenStore.getGeneration()) return fulfillWithValue(null, { sessionGeneration });
    Sentry.setUser({ id: user.id });
    return fulfillWithValue(user, { sessionGeneration });
  } catch (e: unknown) {
    // Only drop the stored session on a genuine auth failure (401/403). A
    // network/timeout (statusCode 0) or transient server error (5xx, e.g. a
    // cold-start 503) must keep the token so a later launch can still restore.
    const statusCode = (e as ApiError | undefined)?.statusCode;
    if (sessionGeneration === tokenStore.getGeneration() && (statusCode === 401 || statusCode === 403)) {
      await tokenStore.clear();
    }
    return fulfillWithValue(null, { sessionGeneration });
  }
});

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    clearError(state) {
      state.error = null;
    },
    /**
     * Broadcast when the local session is fully torn down (logout success/failure,
     * or successful account deletion). Other slices match this so they reset even
     * when logout.rejected (network down) still clears tokens locally.
     */
    sessionEnded() {
      // no local state change beyond what the logout cases already do
    },
  },
  extraReducers: (builder) => {
    const pending = (state: AuthState) => {
      state.loading = true;
      state.error = null;
    };
    const rejected = (state: AuthState, action: { payload?: unknown }) => {
      state.loading = false;
      state.error = (action.payload as string | undefined) ?? 'Something went wrong';
    };

    builder
      .addCase(login.pending, pending)
      .addCase(login.fulfilled, (state, action) => {
        state.loading = false;
        if (state.sessionGeneration !== null && action.meta.sessionGeneration < state.sessionGeneration) return;
        state.user = action.payload;
        state.sessionGeneration = action.payload === null ? null : action.meta.sessionGeneration;
        state.profileSetupComplete = true;
      })
      .addCase(login.rejected, rejected)

      .addCase(register.pending, pending)
      .addCase(register.fulfilled, (state, action) => {
        state.loading = false;
        if (state.sessionGeneration !== null && action.meta.sessionGeneration < state.sessionGeneration) return;
        state.user = action.payload;
        state.sessionGeneration = action.payload === null ? null : action.meta.sessionGeneration;
        // New user — drive them to ProfileCreation before Main.
        state.profileSetupComplete = false;
      })
      .addCase(register.rejected, rejected)

      .addCase(loginWithGoogle.pending, pending)
      .addCase(loginWithGoogle.fulfilled, (state, action) => {
        state.loading = false;
        if (state.sessionGeneration !== null && action.meta.sessionGeneration < state.sessionGeneration) return;
        state.user = action.payload;
        state.sessionGeneration = action.payload === null ? null : action.meta.sessionGeneration;
        state.profileSetupComplete = true;
      })
      .addCase(loginWithGoogle.rejected, rejected)

      // Restore uses its own `restoring` flag (not the shared `loading`) so the
      // splash gate can't fire during an active login/register on the AuthScreen.
      .addCase(restoreSession.pending, (state) => {
        state.restoring = true;
        state.error = null;
      })
      .addCase(restoreSession.fulfilled, (state, action) => {
        state.restoring = false;
        if (state.sessionGeneration !== null && action.meta.sessionGeneration < state.sessionGeneration) return;
        state.user = action.payload;
        state.sessionGeneration = action.payload === null ? null : action.meta.sessionGeneration;
        // Do not force true when a user is present — wait for profile/fetch matcher.
        if (action.payload == null) {
          state.profileSetupComplete = true;
        }
      })
      .addCase(restoreSession.rejected, (state) => {
        state.restoring = false;
        state.user = null;
        state.sessionGeneration = null;
      })

      .addCase(logout.pending, (state) => {
        state.loading = true;
      })
      .addCase(logout.fulfilled, (state) => {
        state.loading = false;
        state.user = null;
        state.sessionGeneration = null;
        state.error = null;
        state.profileSetupComplete = true;
      })
      .addCase(logout.rejected, (state) => {
        // Network failed but we still clear locally.
        state.loading = false;
        state.user = null;
        state.sessionGeneration = null;
        state.error = null;
        state.profileSetupComplete = true;
      })

      .addCase(deleteAccount.pending, pending)
      .addCase(deleteAccount.fulfilled, (state) => {
        state.loading = false;
        state.user = null;
        state.sessionGeneration = null;
        state.error = null;
        state.profileSetupComplete = true;
      })
      // Keep the session on failure so the user can correct the password or cancel.
      .addCase(deleteAccount.rejected, rejected)
      // Derive completion from the backend-computed profileComplete field (bio IS NOT NULL).
      // Catches both fetch and update so any profile response keeps the gate in sync.
      // String-matched to avoid a circular import with profileSlice.
      .addMatcher(
        (action) =>
          action.type === 'profile/fetch/fulfilled' ||
          action.type === 'profile/update/fulfilled',
        (state, action: PayloadAction<UserProfile>) => {
          state.profileSetupComplete = action.payload.profileComplete;
        },
      );
  },
});

export const { clearError, sessionEnded } = authSlice.actions;
export default authSlice.reducer;
