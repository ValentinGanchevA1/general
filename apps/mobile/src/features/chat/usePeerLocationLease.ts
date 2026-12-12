import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { LocationShareSession } from '@g88/shared';
import { getJson } from '@/api/client';
import type { useSocket } from '@/realtime/useSocket';

export const PEER_LOCATION_LEASE_MS = 15_000;
const REFRESH_MS = 10_000;
const MIN_REQUEST_GAP_MS = 1_000;

interface Lease {
  scope: string;
  session: LocationShareSession;
  expiresAt: number;
}

/**
 * Peer coordinates are rendered only from a recent authorized REST snapshot.
 * Socket packets are hints, not authority to populate or extend the lease.
 * A lost terminal hint therefore cannot keep an old point visible indefinitely.
 */
export function usePeerLocationLease(
  conversationId: string,
  viewerId: string,
  enabled: boolean,
  connected: boolean,
  on: ReturnType<typeof useSocket>['on'],
): { session: LocationShareSession | null; getCurrentSession: () => LocationShareSession | null } {
  const scope = JSON.stringify([viewerId, conversationId]);
  const [lease, setLease] = useState<Lease | null>(null);
  const current = useRef<Lease | null>(null);

  useEffect(() => {
    current.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Invalidate the snapshot before resubscribing.
    setLease(null);
    if (!enabled || !connected || !viewerId) return;

    let disposed = false;
    let active = AppState.currentState === 'active';
    let pending: AbortController | null = null;
    let expiry: ReturnType<typeof setTimeout> | null = null;
    let lastAttempt = Number.NEGATIVE_INFINITY;

    function clearLease() {
      if (expiry !== null) clearTimeout(expiry);
      expiry = null;
      current.current = null;
      setLease(null);
    }

    function invalidate() {
      pending?.abort();
      pending = null;
      clearLease();
    }

    async function refresh() {
      const began = Date.now();
      if (disposed || !active || pending || began - lastAttempt < MIN_REQUEST_GAP_MS) return;
      lastAttempt = began;
      const request = new AbortController();
      pending = request;
      const isCurrent = () => !disposed && active && pending === request && !request.signal.aborted;
      try {
        const session = await getJson<LocationShareSession | null>(
          `/conversations/${conversationId}/location-session`,
          { signal: request.signal, timeout: 5_000, headers: { 'Cache-Control': 'no-cache, no-store' } },
        );
        if (!isCurrent()) return;
        const terminal = session?.endsAt == null ? Infinity : Date.parse(session.endsAt);
        const expiresAt = Math.min(began + PEER_LOCATION_LEASE_MS, terminal);
        if (session?.conversationId !== conversationId || session.sharerId === viewerId
          || session.status !== 'active' || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          clearLease();
          return;
        }
        clearLease();
        const next = { scope, session, expiresAt };
        current.current = next;
        setLease(next);
        expiry = setTimeout(() => {
          if (current.current === next) clearLease();
        }, expiresAt - Date.now());
      } catch {
        if (isCurrent()) clearLease();
      } finally {
        if (pending === request) pending = null;
      }
    }

    function lifecycleChanged() {
      invalidate();
      void refresh();
    }
    const unsubStarted = on('location:share:started', event => {
      if (event.session.conversationId === conversationId) lifecycleChanged();
    });
    const unsubEnded = on('location:share:ended', event => {
      if (event.conversationId === conversationId) lifecycleChanged();
    });
    // The periodic snapshot is also the recovery path for lost Redis hints.
    const interval = setInterval(() => { void refresh(); }, REFRESH_MS);
    const subscription = AppState.addEventListener('change', state => {
      active = state === 'active';
      invalidate();
      if (active) {
        lastAttempt = Number.NEGATIVE_INFINITY;
        void refresh();
      }
    });
    void refresh();
    return () => {
      disposed = true;
      pending?.abort();
      if (expiry !== null) clearTimeout(expiry);
      current.current = null;
      clearInterval(interval);
      subscription.remove();
      unsubStarted();
      unsubEnded();
    };
  }, [scope, conversationId, viewerId, enabled, connected, on]);

  const getCurrentSession = useCallback(() => {
    const value = current.current;
    return enabled && connected && AppState.currentState === 'active'
      && value?.scope === scope && value.expiresAt > Date.now() ? value.session : null;
  }, [scope, enabled, connected]);

  const visible = enabled && connected && AppState.currentState === 'active'
    // eslint-disable-next-line react-hooks/purity -- A delayed expiry timer must not reveal expired coordinates.
    && lease?.scope === scope && lease.expiresAt > Date.now() ? lease.session : null;
  return { session: visible, getCurrentSession };
}
