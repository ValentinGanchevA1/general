import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useVerificationSocket } from '../src/features/verification/hooks/useVerificationSocket';
import { pendingVerificationsKey } from '../src/features/verification/query-keys';
import { clearSession, getAccessToken, getRefreshToken, getStoredUser, setSession } from '../src/lib/auth-storage';
import { refreshAccessToken } from '../src/lib/api-client';

const element = document.getElementById('root');
if (!element) throw new Error('Missing fixture root');
const root = createRoot(element);
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const key = pendingVerificationsKey();
let refreshSettled = false;
let refreshResult: string | null = null;

function Probe() {
  const { isConnected } = useVerificationSocket();
  return <output id="connection">{isConnected ? 'connected' : 'disconnected'}</output>;
}

function replaceSession(accessToken: string, refreshToken: string, id: string): void {
  setSession(
    { id, displayName: 'Fixture admin', email: 'admin@example.invalid', verification: 'id', avatarUrl: null },
    { accessToken, refreshToken, expiresAt: '2099-01-01T00:00:00.000Z' },
  );
}

function markFresh(): void {
  queryClient.setQueryData(key, { items: [], total: 0 });
}

Object.assign(globalThis, {
  nexusAdminE2E: {
    start(accessToken: string, refreshToken: string, id: string) {
      flushSync(() => root.render(null));
      clearSession();
      queryClient.clear();
      refreshSettled = false;
      refreshResult = null;
      replaceSession(accessToken, refreshToken, id);
      markFresh();
      flushSync(() => root.render(
        <QueryClientProvider client={queryClient}><Probe /></QueryClientProvider>,
      ));
    },
    replaceSession,
    logout: clearSession,
    unmount() { flushSync(() => root.render(null)); },
    markFresh,
    observeRefresh() {
      refreshSettled = false;
      refreshResult = null;
      void refreshAccessToken().then(result => {
        refreshResult = result;
        refreshSettled = true;
      });
    },
    snapshot() {
      return {
        access: getAccessToken(),
        refresh: getRefreshToken(),
        userId: getStoredUser()?.id ?? null,
        connected: document.getElementById('connection')?.textContent === 'connected',
        invalidated: queryClient.getQueryState(key)?.isInvalidated === true,
        refreshSettled,
        refreshResult,
      };
    },
  },
});
