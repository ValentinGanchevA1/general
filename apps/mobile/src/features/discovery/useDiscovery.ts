import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import axios from 'axios';

import {
  applyDiscoveryDiff,
  getDiscoveryPointKey,
  isEntityZoom,
  type DiscoveryResponse,
  type DiscoveryPoint,
  type DiscoveryRankBy,
  type EntityKind,
  type EntityPoint,
  type ListingMode,
  type MarketplaceDiscoveryQuery,
  type MarketplaceDiscoverySubscriptionPayload,
  type MarketplaceKind,
  type MarketplaceListingMeta,
  type Viewport,
} from '@g88/shared';

import { postJson, type SessionRequestConfig } from '@/api/client';
import { tokenStore } from '@/api/tokenStore';
import { useAppDispatch, useAppSelector } from '@/hooks/redux';
import {
  removePoint,
  setDiscoveryZoom,
  setPoints,
  upsertPoint,
} from '@/features/discovery/discoverySlice';
import { createDiscoveryMutationLog } from '@/features/discovery/discoveryMutationLog';
import { DiscoveryRequestBudget } from '@/features/discovery/discoveryRequestBudget';
import { replayDiscoveryMutations } from '@/features/discovery/discoveryMutationReplay';
import { mapDiscoveryRankStore } from '@/features/map/mapDiscoveryRank.store';
import { marketplaceKindMapFilterStore } from '@/features/map/marketplaceKindMapFilter.store';
import { useSocket } from '@/realtime/useSocket';
import { extractMessage } from '@/utils/extractMessage';

// Canonical ASCII order keeps filter and request keys independent of locale.
function compareEntityKinds(left: EntityKind, right: EntityKind): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

// Process-wide counter prevents a remounted hook from reusing a generation.
let nextViewportGeneration = 0;

interface UseDiscoveryArgs {
  zoom: number;
  viewport: Viewport | null;
  kinds?: EntityKind[];
  topic?: string | null;
  listingMode?: ListingMode | undefined;
  friendsOnly?: boolean;
  datingOnly?: boolean;
  rankBy?: DiscoveryRankBy;
  debounceMs?: number;
  enabled?: boolean;
}

interface UseDiscoveryResult {
  data: DiscoveryResponse | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

function isViewportTooLarge(vp: Viewport): boolean {
  const latSpan = Math.abs(vp.ne.lat - vp.sw.lat);
  const rawLng = vp.ne.lng - vp.sw.lng;
  const lngSpan = ((rawLng % 360) + 360) % 360;
  const lngNorm = lngSpan > 180 ? 360 - lngSpan : lngSpan;
  return latSpan > 15 || lngNorm > 15;
}

function isPointInViewport(point: EntityPoint, viewport: Viewport): boolean {
  const withinLatitude = point.lat >= viewport.sw.lat && point.lat <= viewport.ne.lat;
  if (!withinLatitude) return false;

  if (viewport.sw.lng <= viewport.ne.lng) {
    return point.lng >= viewport.sw.lng && point.lng <= viewport.ne.lng;
  }

  // Antimeridian-crossing viewport.
  return point.lng >= viewport.sw.lng || point.lng <= viewport.ne.lng;
}

function matchesRealtimeQuery(
  point: EntityPoint,
  viewport: Viewport,
  kinds: readonly EntityKind[] | undefined,
  listingMode: ListingMode | undefined,
  marketplaceKind: MarketplaceKind | undefined,
  friendsOnly: boolean,
): boolean {
  if (!isPointInViewport(point, viewport)) return false;
  if (kinds != null && kinds.length > 0 && !kinds.includes(point.kind)) return false;

  if (friendsOnly) {
    return point.kind === 'user' && point.meta.isFriend === true;
  }

  if (listingMode != null && point.kind === 'listing') {
    if ((point.meta.mode ?? 'sell') !== listingMode) return false;
  }

  if (marketplaceKind != null && point.kind === 'listing') {
    const meta = point.meta as MarketplaceListingMeta;
    if ((meta.mode ?? 'sell') !== 'sell') return false;
    if ((meta.marketplaceKind ?? 'for_sale') !== marketplaceKind) return false;
  }

  return true;
}

export function useDiscovery({
  zoom,
  viewport,
  kinds,
  topic,
  listingMode,
  friendsOnly = false,
  datingOnly = false,
  rankBy = 'relevance',
  debounceMs = 250,
  enabled: requestedEnabled = true,
}: UseDiscoveryArgs): UseDiscoveryResult {
  const dispatch = useAppDispatch();
  const viewerId = useAppSelector((state) => state.auth.user?.id ?? null);
  const committedGeneration = useAppSelector((state) => state.auth.sessionGeneration);
  const observedGeneration = useSyncExternalStore(tokenStore.subscribeSessionGeneration, tokenStore.getGeneration);
  const [boundSession, setBoundSession] = useState(() => ({ viewerId, generation: committedGeneration }));
  const enabled = requestedEnabled && viewerId !== null && committedGeneration !== null
    && committedGeneration === observedGeneration && boundSession.viewerId === viewerId
    && boundSession.generation === committedGeneration;
  const points = useAppSelector((state) => state.discovery.points);
  const { on, socket, connected } = useSocket();
  const marketplaceKindFilter = useSyncExternalStore(
    marketplaceKindMapFilterStore.subscribe,
    marketplaceKindMapFilterStore.getSnapshot,
    marketplaceKindMapFilterStore.getSnapshot,
  );
  const marketplaceKind: MarketplaceKind | undefined =
    listingMode === 'buy' || friendsOnly || datingOnly || marketplaceKindFilter === 'all'
      ? undefined
      : marketplaceKindFilter;
  const [data, setData] = useState<DiscoveryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [budgetRetryTick, setBudgetRetryTick] = useState(0);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);

  useEffect(() => {
    mapDiscoveryRankStore.set(rankBy);
  }, [rankBy]);

  useEffect(() => () => {
    mapDiscoveryRankStore.reset();
  }, []);

  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeViewportGeneration = useRef<string | null>(null);
  const acknowledgedViewportGeneration = useRef<string | null>(null);
  const lastFetchKey = useRef<string>('');
  const prevHashRef = useRef<string | null>(null);
  // This remains the exact HTTP snapshot baseline associated with prevHashRef.
  // Realtime reconciliation is committed to Redux separately and must not
  // contaminate the next server diff baseline.
  const cachedPointsRef = useRef<DiscoveryPoint[]>([]);
  const mutationLogRef = useRef(createDiscoveryMutationLog());
  const requestBudgetRef = useRef(new DiscoveryRequestBudget());
  const budgetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A filter transition is not an ordinary pan. Never carry the previous
  // filter's authorized baseline into a different discovery context.
  const filterKey = JSON.stringify({
    kinds: [...new Set(kinds ?? [])].sort(compareEntityKinds),
    topic: topic ?? null,
    listingMode: listingMode ?? null,
    marketplaceKind: marketplaceKind ?? null,
    friendsOnly,
    datingOnly,
    rankBy,
  });
  const filterRef = useRef(filterKey);
  const [boundFilterKey, setBoundFilterKey] = useState(filterKey);
  const ownerRef = useRef(viewerId);
  const sessionRef = useRef(committedGeneration);

  const clearPrivateSnapshot = useCallback(() => {
    activeViewportGeneration.current = null;
    acknowledgedViewportGeneration.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    if (budgetTimerRef.current) clearTimeout(budgetTimerRef.current);
    debounceTimer.current = null;
    budgetTimerRef.current = null;
    lastFetchKey.current = '';
    prevHashRef.current = null;
    cachedPointsRef.current = [];
    mutationLogRef.current.reset();
    dispatch(setPoints([]));
    setData(null);
    setError(null);
    setLoading(false);
  }, [dispatch]);

  // A token change can precede the Redux auth transition. Immediately hide
  // private pins; do not adopt the new credentials for the old Redux viewer.
  useLayoutEffect(() => tokenStore.subscribeSessionGeneration(() => {
    if (tokenStore.getGeneration() !== sessionRef.current) clearPrivateSnapshot();
  }), [clearPrivateSnapshot]);

  useLayoutEffect(() => {
    if (ownerRef.current === viewerId && sessionRef.current === committedGeneration) return;
    ownerRef.current = viewerId;
    sessionRef.current = committedGeneration;
    setBoundSession({ viewerId, generation: committedGeneration });
    clearPrivateSnapshot();
    requestBudgetRef.current = new DiscoveryRequestBudget();
  }, [viewerId, committedGeneration, clearPrivateSnapshot]);

  useLayoutEffect(() => {
    if (filterRef.current === filterKey) return;
    filterRef.current = filterKey;
    setBoundFilterKey(filterKey);
    clearPrivateSnapshot();
  }, [filterKey, clearPrivateSnapshot]);

  const fetchNow = useCallback(
    async (
      vp: Viewport,
      z: number,
      k?: EntityKind[],
      t?: string | null,
      lm?: ListingMode,
      mk?: MarketplaceKind,
      fo?: boolean,
      dating?: boolean,
      rb?: DiscoveryRankBy,
    ) => {
      const sessionGeneration = sessionRef.current;
      if (viewerId === null || sessionGeneration === null || sessionGeneration !== committedGeneration
        || ownerRef.current !== viewerId || tokenStore.getGeneration() !== sessionGeneration) return;
      dispatch(setDiscoveryZoom(z));

      if (isViewportTooLarge(vp)) {
        abortRef.current?.abort();
        abortRef.current = null;
        lastFetchKey.current = '';
        prevHashRef.current = null;
        cachedPointsRef.current = [];
        mutationLogRef.current.reset();
        dispatch(setPoints([]));
        setData({
          points: [],
          resolution: 0,
          generatedAt: new Date().toISOString(),
          viewportHash: 'too-large',
          diff: null,
        });
        setLoading(false);
        setError(null);
        return;
      }

      const effectiveRank = rb ?? 'relevance';
      const key = JSON.stringify({
        viewerId,
        sessionGeneration,
        vp,
        z,
        k: [...new Set(k ?? [])].sort(compareEntityKinds),
        t: t ?? null,
        lm: lm ?? null,
        mk: mk ?? null,
        fo: fo === true,
        dating: dating === true,
        rb: effectiveRank,
      });
      if (key === lastFetchKey.current) return;

      // Each cancelled HTTP attempt may still reach the server. Keep a
      // conservative rolling budget below the endpoint's 30/min tracker cap,
      // coalescing pending gestures to the most recent settled viewport.
      const budgetDelayMs = requestBudgetRef.current.tryAcquire(Date.now());
      if (budgetDelayMs > 0) {
        // A previous failure no longer describes the new queued viewport.
        // Show the pending refresh, not a stale interruption banner.
        setLoading(true);
        setError(null);
        if (budgetTimerRef.current) clearTimeout(budgetTimerRef.current);
        budgetTimerRef.current = setTimeout(() => {
          budgetTimerRef.current = null;
          setBudgetRetryTick((tick) => tick + 1);
        }, budgetDelayMs);
        return;
      }

      lastFetchKey.current = key;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const requestMutationSequence = mutationLogRef.current.currentSequence();

      setLoading(true);
      setError(null);

      try {
        const body: MarketplaceDiscoveryQuery = {
          viewport: vp,
          zoom: z,
          ...(k ? { kinds: k } : {}),
          ...(t ? { topic: t } : {}),
          ...(lm ? { listingMode: lm } : {}),
          ...(mk ? { marketplaceKind: mk } : {}),
          ...(fo ? { friendsOnly: true } : {}),
          ...(dating ? { datingOnly: true } : {}),
          ...(effectiveRank !== 'relevance' ? { rankBy: effectiveRank } : {}),
          ...(prevHashRef.current ? { prevViewportHash: prevHashRef.current } : {}),
        };

        const config: SessionRequestConfig = { signal: ctrl.signal, sessionGeneration };
        const res = await postJson<MarketplaceDiscoveryQuery, DiscoveryResponse>(
          '/discovery/nearby',
          body,
          config,
        );

        if (ctrl.signal.aborted || abortRef.current !== ctrl || ownerRef.current !== viewerId
          || tokenStore.getGeneration() !== sessionGeneration) return;

        prevHashRef.current = res.viewportHash;
        const httpPoints = res.diff
          ? applyDiscoveryDiff(cachedPointsRef.current, res.diff)
          : res.points;
        cachedPointsRef.current = httpPoints;

        const reconciledPoints = replayDiscoveryMutations(
          httpPoints,
          mutationLogRef.current.mutationsAfter(requestMutationSequence),
          requestMutationSequence,
        );

        dispatch(setPoints(reconciledPoints));
        setData({ ...res, points: reconciledPoints, diff: null });
        mutationLogRef.current.reset();
      } catch (err) {
        if (axios.isCancel(err) || ctrl.signal.aborted || abortRef.current !== ctrl
          || tokenStore.getGeneration() !== sessionGeneration) return;
        lastFetchKey.current = '';
        setError(extractMessage(err, 'Discovery failed'));
      } finally {
        if (!ctrl.signal.aborted && abortRef.current === ctrl) setLoading(false);
        if (abortRef.current === ctrl) abortRef.current = null;
      }
    },
    [dispatch, viewerId, committedGeneration],
  );

  useLayoutEffect(() => {
    if (budgetTimerRef.current) clearTimeout(budgetTimerRef.current);
    budgetTimerRef.current = null;
    if (!enabled || !viewport) {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      abortRef.current?.abort();
      abortRef.current = null;
      lastFetchKey.current = '';
      prevHashRef.current = null;
      cachedPointsRef.current = [];
      mutationLogRef.current.reset();
      return;
    }

    // A new valid query invalidates an in-flight response immediately. Waiting
    // until the next debounced fetch starts leaves a window where stale A data
    // can commit after the UI has already moved to query B.
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      lastFetchKey.current = '';
    }

    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      void fetchNow(
        viewport,
        zoom,
        kinds,
        topic,
        listingMode,
        marketplaceKind,
        friendsOnly,
        datingOnly,
        rankBy,
      );
    }, debounceMs);
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [
    enabled,
    viewport,
    zoom,
    kinds,
    topic,
    listingMode,
    marketplaceKind,
    friendsOnly,
    datingOnly,
    rankBy,
    debounceMs,
    fetchNow,
    budgetRetryTick,
  ]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (budgetTimerRef.current) clearTimeout(budgetTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    activeViewportGeneration.current = null;
    acknowledgedViewportGeneration.current = null;
    if (
      !enabled ||
      viewerId === null ||
      viewport == null ||
      !connected ||
      socket == null ||
      isViewportTooLarge(viewport)
    ) {
      return;
    }

    const subscriptionSession = sessionRef.current;
    if (subscriptionSession === null || subscriptionSession !== committedGeneration
      || tokenStore.getGeneration() !== subscriptionSession) return;
    const generation = String(++nextViewportGeneration);
    activeViewportGeneration.current = generation;
    const payload: MarketplaceDiscoverySubscriptionPayload = {
      clientGeneration: generation,
      expectedViewerId: viewerId,
      viewport,
      zoom,
      ...(kinds ? { kinds } : {}),
      ...(topic ? { topic } : {}),
      ...(listingMode ? { listingMode } : {}),
      ...(marketplaceKind ? { marketplaceKind } : {}),
      ...(friendsOnly ? { friendsOnly: true } : {}),
      ...(datingOnly ? { datingOnly: true } : {}),
      ...(rankBy !== 'relevance' ? { rankBy } : {}),
    };

    // The extended shared payload is structurally compatible with the legacy
    // socket event type; the server DTO owns validation/whitelisting of the new
    // marketplaceKind field. Re-runs on reconnect because `connected` changes.
    socket.emit('discovery:subscribe', payload, (ack) => {
      if (activeViewportGeneration.current !== generation) return;
      if (ack.ok && socket.connected && ownerRef.current === viewerId && ack.data.viewerId === viewerId
        && tokenStore.getGeneration() === subscriptionSession) {
        acknowledgedViewportGeneration.current = generation;
      }
      else activeViewportGeneration.current = null;
    });

    return () => {
      if (activeViewportGeneration.current === generation) activeViewportGeneration.current = null;
      if (acknowledgedViewportGeneration.current === generation) acknowledgedViewportGeneration.current = null;
      if (socket.connected) {
        socket.emit('discovery:unsubscribe', () => undefined);
      }
    };
  }, [
    connected,
    viewerId,
    committedGeneration,
    datingOnly,
    enabled,
    friendsOnly,
    kinds,
    listingMode,
    marketplaceKind,
    rankBy,
    socket,
    topic,
    viewport,
    zoom,
    subscriptionEpoch,
  ]);

  useLayoutEffect(() => {
    const generation = activeViewportGeneration.current;
    // Clusters remain HTTP-authoritative. Topic and dating filters cannot be
    // reconstructed safely from the sanitized realtime point alone, so those
    // modes intentionally keep HTTP discovery as their only source for now.
    if (
      !enabled ||
      viewport == null ||
      !isEntityZoom(zoom) ||
      generation === null ||
      (topic != null && topic.trim() !== '') ||
      datingOnly
    ) {
      return;
    }

    const applyRealtimePoint = (point: EntityPoint): void => {
      const key = getDiscoveryPointKey(point);
      if (
        matchesRealtimeQuery(
          point,
          viewport,
          kinds,
          listingMode,
          marketplaceKind,
          friendsOnly,
        )
      ) {
        mutationLogRef.current.recordUpsert(point);
        dispatch(upsertPoint(point));
      } else {
        mutationLogRef.current.recordRemove(key);
        dispatch(removePoint(key));
      }
    };

    const isCurrent = (received: string | undefined) =>
      ownerRef.current === viewerId && tokenStore.getGeneration() === sessionRef.current
      && received === generation && activeViewportGeneration.current === generation
      && acknowledgedViewportGeneration.current === generation;
    const unsubscribeEnter = on('discovery:entity:enter', ({ point, clientGeneration }) => {
      if (isCurrent(clientGeneration)) applyRealtimePoint(point);
    });
    const unsubscribeUpdate = on('discovery:entity:update', ({ point, clientGeneration }) => {
      if (isCurrent(clientGeneration)) applyRealtimePoint(point);
    });
    const unsubscribeLeave = on('discovery:entity:leave', ({ key, clientGeneration }) => {
      if (!isCurrent(clientGeneration)) return;
      mutationLogRef.current.recordRemove(key);
      dispatch(removePoint(key));
    });

    const unsubscribeInvalidation = on('discovery:invalidate', ({ clientGeneration }) => {
      if (!isCurrent(clientGeneration)) return;
      // Fence the current generation immediately; old queued packets cannot
      // repopulate the map while the fresh authorized request is pending.
      activeViewportGeneration.current = null;
      acknowledgedViewportGeneration.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
      lastFetchKey.current = '';
      prevHashRef.current = null;
      cachedPointsRef.current = [];
      mutationLogRef.current.reset();
      dispatch(setPoints([]));
      setData(null);
      setSubscriptionEpoch(epoch => epoch + 1);
      setBudgetRetryTick(tick => tick + 1);
    });

    return () => {
      unsubscribeEnter();
      unsubscribeUpdate();
      unsubscribeLeave();
      unsubscribeInvalidation();
    };
  }, [
    enabled,
    viewport,
    zoom,
    kinds,
    topic,
    listingMode,
    marketplaceKind,
    friendsOnly,
    datingOnly,
    connected,
    socket,
    rankBy,
    subscriptionEpoch,
    viewerId,
    committedGeneration,
    on,
    dispatch,
  ]);

  const refresh = useCallback(() => {
    if (!enabled || !viewport) return;
    if (budgetTimerRef.current) clearTimeout(budgetTimerRef.current);
    budgetTimerRef.current = null;
    lastFetchKey.current = '';
    prevHashRef.current = null;
    cachedPointsRef.current = [];
    mutationLogRef.current.reset();
    void fetchNow(
      viewport,
      zoom,
      kinds,
      topic,
      listingMode,
      marketplaceKind,
      friendsOnly,
      datingOnly,
      rankBy,
    );
  }, [
    enabled,
    viewport,
    zoom,
    kinds,
    topic,
    listingMode,
    marketplaceKind,
    friendsOnly,
    datingOnly,
    rankBy,
    fetchNow,
  ]);

  const canonicalData = useMemo<DiscoveryResponse | null>(() => {
    if (!enabled || boundFilterKey !== filterKey || data == null) return null;
    return { ...data, points };
  }, [data, points, enabled, boundFilterKey, filterKey]);

  const visibleLoading = enabled && boundFilterKey === filterKey && viewport != null ? loading : false;
  return { data: canonicalData, loading: visibleLoading, error: enabled && boundFilterKey === filterKey ? error : null, refresh };
}
