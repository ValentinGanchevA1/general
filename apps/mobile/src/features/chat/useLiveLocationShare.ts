import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';

import { appAlert } from '@/ui/appAlert';
import { usePeerLocationLease } from './usePeerLocationLease';

import type {
  ChatLocation,
  LocationShareDuration,
  LocationShareSession,
} from '@g88/shared';

import { getJson } from '@/api/client';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import { messageReceived } from '@/features/chat/chatSlice';
import { emitE2EDeviceProbe } from '@/features/chat/e2eDeviceProbe';
import { useUserLocation } from '@/features/location/useUserLocation';
import {
  locationShareStart,
  locationShareStop,
  locationShareUpdate,
  useSocket,
} from '@/realtime/useSocket';

const MIN_EMIT_MS = 5_000;
const FALLBACK_INTERVAL_MS = 15_000;

interface UseLiveLocationShareResult {
  session: LocationShareSession | null;
  starting: boolean;
  stopping: boolean;
  isSharer: boolean;
  start: (duration: LocationShareDuration) => Promise<void>;
  stop: () => Promise<void>;
  openInMaps: () => void;
}

export function useLiveLocationShare(
  conversationId: string,
  enabled = true,
): UseLiveLocationShareResult {
  const dispatch = useAppDispatch();
  const myUserId = useAppSelector((s) => s.auth.user?.id ?? '');
  const { on, connected } = useSocket();
  const {
    coords: sharedCoords,
    getCurrentLocation,
  } = useUserLocation();
  const sharedLat = sharedCoords?.lat;
  const sharedLng = sharedCoords?.lng;

  // Keep the sharer's own controls separate from the receiver's privacy lease.
  const [ownedSession, setOwnedSession] = useState<LocationShareSession | null>(null);
  const ownSession = enabled && ownedSession?.sharerId === myUserId
    && ownedSession.conversationId === conversationId ? ownedSession : null;
  const { session: peerSession, getCurrentSession: getPeerSession } = usePeerLocationLease(conversationId, myUserId, enabled && !ownSession, connected, on);
  const session = ownSession ?? peerSession;
  const scope = JSON.stringify([myUserId, conversationId, enabled]);
  const scopeRef = useRef(scope);
  const ownGeneration = useRef(0);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);

  const sessionRef = useRef<LocationShareSession | null>(null);
  const lastEmitRef = useRef(0);
  const latestCoordsRef = useRef<ChatLocation | null>(null);

  useEffect(() => {
    sessionRef.current = ownSession;
  }, [ownSession]);

  useEffect(() => {
    scopeRef.current = scope;
    ownGeneration.current += 1;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Clear the previous account or conversation on scope change.
    setOwnedSession(null);
    setStarting(false);
    setStopping(false);
    lastEmitRef.current = 0;
    latestCoordsRef.current = null;
  }, [scope]);

  const isSharer = enabled && !!session && session.sharerId === myUserId;

  // Cold-open hydrate. Group conversations deliberately pass enabled=false so
  // opening group chat never probes DM-only precise-location session state.
  useEffect(() => {
    if (!enabled || !myUserId) return;

    let cancelled = false;
    const generation = ownGeneration.current;
    void (async () => {
      try {
        const active = await getJson<LocationShareSession | null>(
          `/conversations/${conversationId}/location-session`,
        );
        if (!cancelled && generation === ownGeneration.current && active?.status === 'active'
          && active.conversationId === conversationId && active.sharerId === myUserId) {
          setOwnedSession(active);
        }
      } catch {
        // non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId, enabled, myUserId]);

  // Socket listeners are also disabled for group conversations so precise
  // location events never become part of the group-chat presentation layer.
  useEffect(() => {
    if (!enabled) return;

    const unsubStarted = on('location:share:started', (e) => {
      if (e.session.conversationId !== conversationId) return;
      emitE2EDeviceProbe('location_started');
      if (e.session.sharerId === myUserId) {
        ownGeneration.current += 1;
        setOwnedSession(e.session);
      }
      dispatch(messageReceived({ ...e.message, location: null }));
    });
    const unsubUpdate = on('location:share:update', (e) => {
      if (e.conversationId !== conversationId) return;
      emitE2EDeviceProbe('location_update');
      setOwnedSession((prev) =>
        prev && prev.id === e.sessionId
          ? {
              ...prev,
              lastLocation: e.location,
              lastUpdatedAt: e.updatedAt,
            }
          : prev,
      );
    });
    const unsubEnded = on('location:share:ended', (e) => {
      if (e.conversationId !== conversationId) return;
      emitE2EDeviceProbe('location_ended');
      ownGeneration.current += 1;
      setOwnedSession((prev) => (prev && prev.id === e.sessionId ? null : prev));
    });
    return () => {
      unsubStarted();
      unsubUpdate();
      unsubEnded();
    };
  }, [dispatch, enabled, on, conversationId, myUserId]);

  const emitUpdate = useCallback(
    async (location: ChatLocation): Promise<void> => {
      if (!enabled) return;
      const s = sessionRef.current;
      if (!s || s.sharerId !== myUserId || s.status !== 'active') return;
      const now = Date.now();
      if (now - lastEmitRef.current < MIN_EMIT_MS) return;
      lastEmitRef.current = now;
      setOwnedSession((prev) =>
        prev && prev.id === s.id
          ? { ...prev, lastLocation: location, lastUpdatedAt: new Date().toISOString() }
          : prev,
      );
      const ok = await locationShareUpdate(s.id, location);
      if (ok) {
        setOwnedSession((prev) =>
          prev && prev.id === s.id
            ? { ...prev, lastLocation: location, lastUpdatedAt: ok.updatedAt }
            : prev,
        );
      }
    },
    [enabled, myUserId],
  );

  useEffect(() => {
    if (
      !enabled ||
      !isSharer ||
      session?.status !== 'active' ||
      !connected ||
      sharedLat == null ||
      sharedLng == null
    ) {
      return;
    }

    const location = { lat: sharedLat, lng: sharedLng };
    latestCoordsRef.current = location;
    void emitUpdate(location);
  }, [
    enabled,
    isSharer,
    session?.id,
    session?.status,
    connected,
    sharedLat,
    sharedLng,
    emitUpdate,
  ]);

  useEffect(() => {
    if (!enabled || !isSharer || session?.status !== 'active' || !connected) return;

    const interval = setInterval(() => {
      const location = latestCoordsRef.current;
      if (location) void emitUpdate(location);
    }, FALLBACK_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [enabled, isSharer, session?.id, session?.status, connected, emitUpdate]);

  const start = useCallback(
    async (duration: LocationShareDuration): Promise<void> => {
      if (!enabled || !myUserId || starting) return;
      ownGeneration.current += 1;
      setStarting(true);
      try {
        const location = await getCurrentLocation({ requestPermission: true });
        if (scopeRef.current !== scope) return;
        if (!location) {
          appAlert(
            'Location unavailable',
            'Allow location access to share your live location.',
          );
          return;
        }
        latestCoordsRef.current = location;
        const result = await locationShareStart(conversationId, duration, location);
        if (scopeRef.current !== scope) return;
        if (!result) {
          appAlert('Could not share location', 'Check your connection and try again.');
          return;
        }
        setOwnedSession(result);
      } finally {
        if (scopeRef.current === scope) setStarting(false);
      }
    },
    [enabled, myUserId, starting, getCurrentLocation, conversationId, scope],
  );

  const stop = useCallback(async (): Promise<void> => {
    if (!enabled) return;
    const s = sessionRef.current;
    if (!s || s.sharerId !== myUserId || stopping) return;

    const snapshot = s;
    const generation = ++ownGeneration.current;
    setOwnedSession(null);
    setStopping(true);
    try {
      const ok = await locationShareStop(snapshot.id);
      if (scopeRef.current !== scope) return;
      if (!ok && generation === ownGeneration.current) {
        setOwnedSession(snapshot);
        appAlert('Could not stop sharing', 'Try again in a moment.');
      }
    } catch {
      if (scopeRef.current === scope && generation === ownGeneration.current) {
        setOwnedSession(snapshot);
        appAlert('Could not stop sharing', 'Try again in a moment.');
      }
    } finally {
      if (scopeRef.current === scope) setStopping(false);
    }
  }, [enabled, myUserId, stopping, scope]);

  const openInMaps = useCallback((): void => {
    if (!enabled) return;
    const loc = (ownSession ?? getPeerSession())?.lastLocation;
    if (!loc) return;
    const { lat, lng } = loc;
    const url =
      Platform.OS === 'ios'
        ? `maps:0,0?q=${lat},${lng}`
        : `geo:${lat},${lng}?q=${lat},${lng}`;
    void Linking.openURL(url).catch(() => {
      void Linking.openURL(`https://maps.google.com/?q=${lat},${lng}`);
    });
  }, [enabled, ownSession, getPeerSession]);

  return {
    session: enabled ? session : null,
    starting: enabled ? starting : false,
    stopping: enabled ? stopping : false,
    isSharer,
    start,
    stop,
    openInMaps,
  };
}