import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import type { ListPendingResponseDto, VerificationUpdatedEvent } from '@g88/shared';
import { AUTH_CHANGED_EVENT, getAccessToken } from '@/lib/auth-storage';
import { refreshAccessToken } from '@/lib/api-client';
import { pendingVerificationsPrefix } from '../query-keys';

/**
 * Resolve Socket.IO base URL for the /admin namespace.
 * Prefer VITE_WS_URL; else derive host from VITE_API_URL; else same hostname
 * as the page (so 127.0.0.1:5173 talks to 127.0.0.1:3001, not localhost).
 * localhost ≠ 127.0.0.1 for browsers (CORS + mixed identity).
 */
function resolveAdminWsUrl(): string {
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL as string;
  }
  const api = (import.meta.env.VITE_API_URL as string | undefined) || '';
  try {
    if (api) {
      const u = new URL(api);
      return `${u.protocol}//${u.host}/admin`;
    }
  } catch {
    // fall through
  }
  if (typeof globalThis.location !== 'undefined' && globalThis.location?.hostname) {
    return `${globalThis.location.protocol}//${globalThis.location.hostname}:3001/admin`;
  }
  return 'http://127.0.0.1:3001/admin';
}

export function useVerificationSocket() {
  const queryClient = useQueryClient();
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    let token = getAccessToken();
    if (!token) {
      setIsConnected(false);
      return;
    }

    const url = resolveAdminWsUrl();
    const socket: Socket = io(url, {
      auth: { token },
      reconnection: true,
      withCredentials: true,
      // Multi-instance Render deployments do not rely on HTTP polling affinity.
      // Redis handles cross-instance fanout; each WebSocket remains on one replica.
      transports: ['websocket'],
    });

    let disposed = false;
    let recovering = false;
    let recoveryAttempted = false;
    const syncAuth = (): void => {
      const next = getAccessToken();
      if (disposed || next === token) return;
      token = next;
      socket.disconnect();
      setIsConnected(false);
      if (next) {
        socket.auth = { token: next };
        socket.connect();
      }
    };
    const recover = async (): Promise<void> => {
      if (disposed || recovering || recoveryAttempted || !getAccessToken()) return;
      recoveryAttempted = true;
      recovering = true;
      try {
        const next = await refreshAccessToken();
        if (!disposed && next && next === getAccessToken()) syncAuth();
      } finally {
        recovering = false;
      }
    };
    globalThis.addEventListener(AUTH_CHANGED_EVENT, syncAuth);
    globalThis.addEventListener('storage', syncAuth);
    socket.on('connect', () => {
      recoveryAttempted = false;
      setIsConnected(true);
      void queryClient.invalidateQueries({ queryKey: [...pendingVerificationsPrefix] });
    });
    socket.on('disconnect', reason => {
      setIsConnected(false);
      if (reason === 'io server disconnect') void recover();
    });
    socket.on('connect_error', (err) => {
      if (import.meta.env.DEV) {
        console.warn('[admin-ws] connect_error', err.message, 'url=', url);
      }
      setIsConnected(false);
      if (!socket.active) void recover();
    });

    socket.on('verification:updated', (data: VerificationUpdatedEvent) => {
      if (data.status === 'pending') {
        queryClient.invalidateQueries({
          queryKey: [...pendingVerificationsPrefix],
        });
        return;
      }

      queryClient.setQueriesData<ListPendingResponseDto>(
        { queryKey: [...pendingVerificationsPrefix] },
        (old) => {
          if (!old) return old;
          const items = old.items.filter(
            (item) => item.id !== data.id && item.userId !== data.userId,
          );
          return {
            ...old,
            items,
            total: Math.max(0, old.total - 1),
          };
        },
      );
      queryClient.invalidateQueries({
        queryKey: [...pendingVerificationsPrefix],
      });
    });

    return () => {
      disposed = true;
      globalThis.removeEventListener(AUTH_CHANGED_EVENT, syncAuth);
      globalThis.removeEventListener('storage', syncAuth);
      socket.disconnect();
    };
  }, [queryClient]);

  return { isConnected };
}
