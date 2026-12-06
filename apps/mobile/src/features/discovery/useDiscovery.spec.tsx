import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { EntityKind, Viewport } from '@g88/shared';

import { useDiscovery } from './useDiscovery';

const mockPostJson = jest.fn();
const mockTryAcquire = jest.fn();
const mockDispatch = jest.fn();
const mockHandlers = new Map<string, (event: unknown) => void>();
const mockSocket = { connected: true, emit: jest.fn() };
let mockConnected = false;
let mockViewerId: string | null = 'viewer-a';
let mockSessionGeneration = 1;
let mockCommittedGeneration: number | null = 1;
const mockSessionListeners = new Set<() => void>();
const mockOn = (name: string, handler: (event: unknown) => void) => {
  mockHandlers.set(name, handler);
  return () => { if (mockHandlers.get(name) === handler) mockHandlers.delete(name); };
};

jest.mock('@/api/tokenStore', () => ({
  tokenStore: {
    getSessionGeneration: () => mockSessionGeneration,
    subscribeSessionGeneration: (listener: () => void) => {
      mockSessionListeners.add(listener);
      return () => { mockSessionListeners.delete(listener); };
    },
  },
}));

jest.mock('@/api/client', () => ({
  postJson: (...args: unknown[]) => mockPostJson(...args),
}));

jest.mock('@/hooks/redux', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (state: { auth: { user: { id: string } | null; sessionGeneration: number | null }; discovery: { points: unknown[] } }) => unknown) =>
    selector({ auth: { user: mockViewerId === null ? null : { id: mockViewerId }, sessionGeneration: mockCommittedGeneration }, discovery: { points: [] } }),
}));

jest.mock('@/realtime/useSocket', () => ({
  useSocket: () => ({
    on: mockOn,
    socket: mockConnected ? mockSocket : null,
    connected: mockConnected,
  }),
}));

jest.mock('./discoveryRequestBudget', () => ({
  DiscoveryRequestBudget: jest.fn().mockImplementation(() => ({
    tryAcquire: (nowMs: number) => mockTryAcquire(nowMs),
  })),
}));

jest.mock('@/features/map/mapDiscoveryRank.store', () => ({
  mapDiscoveryRankStore: {
    subscribe: () => () => undefined,
    getSnapshot: () => 'relevance',
    set: jest.fn(),
    reset: jest.fn(),
  },
}));

jest.mock('@/features/map/marketplaceKindMapFilter.store', () => ({
  marketplaceKindMapFilterStore: {
    subscribe: () => () => undefined,
    getSnapshot: () => 'all',
  },
}));

const VIEWPORT_A: Viewport = {
  sw: { lat: 42, lng: 27 },
  ne: { lat: 43, lng: 28 },
};
const VIEWPORT_B: Viewport = {
  sw: { lat: 42.1, lng: 27.1 },
  ne: { lat: 43.1, lng: 28.1 },
};

describe('useDiscovery request-budget recovery', () => {
  beforeEach(() => {
    mockPostJson.mockReset();
    mockTryAcquire.mockReset();
    mockDispatch.mockReset();
    mockConnected = false;
    mockSocket.emit.mockReset();
    mockHandlers.clear();
  });

  it('clears a stale failure when the next viewport is waiting for request budget', async () => {
    mockTryAcquire.mockReturnValueOnce(0).mockReturnValueOnce(30_000);
    mockPostJson.mockRejectedValue(new Error('A previous nearby request failed'));

    const { result, rerender, unmount } = renderHook(
      ({ viewport }: { viewport: Viewport }) => useDiscovery({
        viewport,
        zoom: 12,
        debounceMs: 1,
      }),
      { initialProps: { viewport: VIEWPORT_A } },
    );

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.loading).toBe(false);
    expect(mockPostJson).toHaveBeenCalledTimes(1);

    rerender({ viewport: VIEWPORT_B });
    await waitFor(() => expect(mockTryAcquire).toHaveBeenCalledTimes(2));

    expect(result.current.loading).toBe(true);
    expect(result.current.error).toBeNull();
    expect(mockPostJson).toHaveBeenCalledTimes(1);

    unmount();
  });
});

describe('useDiscovery viewport wire generation', () => {
  it.each(['missing', 'wrong'] as const)('rejects realtime deltas with a %s authenticated viewer acknowledgement', mode => {
    mockViewerId = 'viewer-a';
    mockConnected = true;
    mockSocket.emit.mockClear();
    mockDispatch.mockClear();
    mockHandlers.clear();
    const { unmount } = renderHook(() => useDiscovery({ viewport: VIEWPORT_A, zoom: 16, debounceMs: 10000 }));
    try {
      const call = mockSocket.emit.mock.calls.filter(item => item[0] === 'discovery:subscribe').at(-1);
      expect(call?.[1]).toMatchObject({ expectedViewerId: 'viewer-a' });
      const generation = call?.[1]?.clientGeneration;
      const point = { kind: 'user', id: 'synthetic', lat: 42.5, lng: 27.5, meta: { displayName: 'QA', verification: 'none' } };
      mockDispatch.mockClear();
      act(() => {
        call?.[2]({ ok: true, data: { subscribed: true, ...(mode === 'wrong' ? { viewerId: 'viewer-b' } : {}) } });
        mockHandlers.get('discovery:entity:update')?.({ point, clientGeneration: generation });
      });
      expect(mockDispatch).not.toHaveBeenCalled();
    } finally { unmount(); mockConnected = false; }
  });

  it('rejects queued old and untagged deltas after overlapping viewport replacement', () => {
    mockConnected = true;
    mockSocket.emit.mockClear();
    mockDispatch.mockClear();
    mockHandlers.clear();
    const { rerender, unmount } = renderHook(
      ({ viewport }: { viewport: Viewport }) => useDiscovery({ viewport, zoom: 16, debounceMs: 10000 }),
      { initialProps: { viewport: VIEWPORT_A } },
    );
    try {
      const firstCall = mockSocket.emit.mock.calls.filter(call => call[0] === 'discovery:subscribe').at(-1);
      const first = firstCall?.[1]?.clientGeneration;
      expect(typeof first).toBe('string');
      rerender({ viewport: VIEWPORT_B });
      const secondCall = mockSocket.emit.mock.calls.filter(call => call[0] === 'discovery:subscribe').at(-1);
      const second = secondCall?.[1]?.clientGeneration;
      expect(typeof second).toBe('string');
      expect(second).not.toBe(first);
      const point = { kind: 'user', id: 'synthetic', lat: 42.5, lng: 27.5, meta: { displayName: 'QA', verification: 'none' } };
      mockDispatch.mockClear();
      act(() => {
        firstCall?.[2]({ ok: true, data: { subscribed: true, viewerId: 'viewer-a' } });
        mockHandlers.get('discovery:entity:update')?.({ point, clientGeneration: second });
        mockHandlers.get('discovery:entity:update')?.({ point, clientGeneration: first });
        mockHandlers.get('discovery:entity:leave')?.({ key: 'user:synthetic', clientGeneration: first });
        mockHandlers.get('discovery:entity:enter')?.({ point });
      });
      expect(mockDispatch).not.toHaveBeenCalled();
      act(() => {
        secondCall?.[2]({ ok: true, data: { subscribed: true, viewerId: 'viewer-a' } });
        mockHandlers.get('discovery:entity:update')?.({ point, clientGeneration: second });
      });
      expect(mockDispatch).toHaveBeenCalledTimes(1);
      expect(mockDispatch.mock.calls[0]?.[0]).toMatchObject({ payload: point });
      mockDispatch.mockClear();
      act(() => mockHandlers.get('discovery:invalidate')?.({ clientGeneration: first }));
      expect(mockDispatch).not.toHaveBeenCalled();
      act(() => mockHandlers.get('discovery:invalidate')?.({ clientGeneration: second }));
      expect(mockDispatch).toHaveBeenCalledWith({ type: 'discovery/setPoints', payload: [] });
      mockDispatch.mockClear();
      act(() => mockHandlers.get('discovery:entity:update')?.({ point, clientGeneration: second }));
      expect(mockDispatch).not.toHaveBeenCalled();
    } finally { unmount(); mockConnected = false; }
  });
});

describe('useDiscovery account isolation', () => {
  beforeEach(() => {
    mockViewerId = 'viewer-a';
    mockSessionGeneration = 1;
    mockCommittedGeneration = 1;
    mockPostJson.mockReset();
    mockTryAcquire.mockReset().mockReturnValue(0);
    mockDispatch.mockClear();
    mockHandlers.clear();
    mockSocket.emit.mockReset();
    mockConnected = true;
  });

  afterEach(() => { mockViewerId = 'viewer-a'; mockSessionGeneration = 1; mockCommittedGeneration = 1; mockConnected = false; });

  it('resumes discovery for a committed same-account login without remounting', async () => {
    const snapshot = { points: [], viewportHash: 'old-session', resolution: 8, generatedAt: '2026-12-04T00:00:00Z', diff: null };
    mockPostJson.mockResolvedValueOnce(snapshot).mockResolvedValueOnce({ ...snapshot, viewportHash: 'new-session' });
    const { result, rerender, unmount } = renderHook(() => useDiscovery({ viewport: VIEWPORT_A, zoom: 16, debounceMs: 1 }));
    try {
      await waitFor(() => expect(result.current.data?.viewportHash).toBe('old-session'));
      act(() => {
        mockSessionGeneration += 1;
        for (const listener of [...mockSessionListeners]) listener();
      });
      expect(result.current.data).toBeNull();
      act(() => result.current.refresh());
      expect(mockPostJson).toHaveBeenCalledTimes(1);
      mockCommittedGeneration = mockSessionGeneration;
      rerender(undefined);
      await waitFor(() => expect(result.current.data?.viewportHash).toBe('new-session'));
      expect(mockPostJson.mock.calls[1]?.[2]).toMatchObject({ sessionGeneration: 2 });
      expect(mockPostJson.mock.calls[1]?.[1]).not.toHaveProperty('prevViewportHash');
    } finally { unmount(); }
  });

  it('clears an already rendered snapshot immediately on session notification before Redux changes', async () => {
    const snapshot = { points: [], viewportHash: 'old-snapshot', resolution: 8, generatedAt: '2026-12-04T00:00:00Z', diff: null };
    mockPostJson.mockResolvedValue(snapshot);
    const { result, unmount } = renderHook(() => useDiscovery({ viewport: VIEWPORT_A, zoom: 16, debounceMs: 1 }));
    try {
      await waitFor(() => expect(result.current.data?.viewportHash).toBe('old-snapshot'));
      mockDispatch.mockClear();
      act(() => {
        mockSessionGeneration += 1;
        for (const listener of [...mockSessionListeners]) listener();
      });
      expect(result.current.data).toBeNull();
      expect(mockDispatch).toHaveBeenCalledWith({ type: 'discovery/setPoints', payload: [] });
      act(() => result.current.refresh());
      expect(mockPostJson).toHaveBeenCalledTimes(1);
    } finally { unmount(); }
  });

  it('deduplicates settled discovery requests for reordered and repeated kinds without clearing the snapshot', async () => {
    jest.useFakeTimers();
    const snapshot = { points: [], viewportHash: 'kind-snapshot', resolution: 8, generatedAt: '2026-12-04T00:00:00Z', diff: null };
    mockPostJson.mockResolvedValueOnce(snapshot).mockResolvedValueOnce({ ...snapshot, viewportHash: 'new-kind-snapshot' });
    const initialKinds: EntityKind[] = ['user', 'event'];
    const reorderedKinds: EntityKind[] = ['event', 'user'];
    const repeatedKinds: EntityKind[] = ['event', 'user', 'event'];
    const { result, rerender, unmount } = renderHook(
      ({ kinds }: { kinds: EntityKind[] }) => useDiscovery({ viewport: VIEWPORT_A, zoom: 16, kinds, debounceMs: 1 }),
      { initialProps: { kinds: initialKinds } },
    );
    try {
      await act(async () => { jest.advanceTimersByTime(1); });
      expect(result.current.data?.viewportHash).toBe('kind-snapshot');
      expect(mockPostJson).toHaveBeenCalledTimes(1);
      expect(initialKinds).toEqual(['user', 'event']);
      expect(mockPostJson.mock.calls[0]?.[1]).toMatchObject({ kinds: ['user', 'event'] });

      for (const kinds of [reorderedKinds, repeatedKinds]) {
        mockDispatch.mockClear();
        rerender({ kinds });
        expect(result.current.data?.viewportHash).toBe('kind-snapshot');
        await act(async () => { jest.advanceTimersByTime(1); });
        expect(mockPostJson).toHaveBeenCalledTimes(1);
        expect(result.current.data?.viewportHash).toBe('kind-snapshot');
        expect(mockDispatch).not.toHaveBeenCalledWith({ type: 'discovery/setPoints', payload: [] });
      }
      expect(mockTryAcquire).toHaveBeenCalledTimes(1);
      expect(reorderedKinds).toEqual(['event', 'user']);
      expect(repeatedKinds).toEqual(['event', 'user', 'event']);

      mockDispatch.mockClear();
      rerender({ kinds: ['event'] });
      expect(result.current.data).toBeNull();
      expect(mockDispatch).toHaveBeenCalledWith({ type: 'discovery/setPoints', payload: [] });
      await act(async () => { jest.advanceTimersByTime(1); });
      expect(mockPostJson).toHaveBeenCalledTimes(2);
      expect(mockPostJson.mock.calls[1]?.[1]).toMatchObject({ kinds: ['event'] });
      expect(mockPostJson.mock.calls[1]?.[1]).not.toHaveProperty('prevViewportHash');
      expect(result.current.data?.viewportHash).toBe('new-kind-snapshot');
    } finally {
      unmount();
      jest.useRealTimers();
    }
  });

  it('clears the previous filter snapshot before the new debounced request is allowed', async () => {
    const snapshot = { points: [], viewportHash: 'friends-snapshot', resolution: 8, generatedAt: '2026-12-04T00:00:00Z', diff: null };
    mockPostJson.mockResolvedValue(snapshot);
    const { result, rerender, unmount } = renderHook(
      ({ friendsOnly, debounceMs }: { friendsOnly: boolean; debounceMs: number }) =>
        useDiscovery({ viewport: VIEWPORT_A, zoom: 16, friendsOnly, debounceMs }),
      { initialProps: { friendsOnly: true, debounceMs: 1 } },
    );
    try {
      await waitFor(() => expect(result.current.data?.viewportHash).toBe('friends-snapshot'));
      mockDispatch.mockClear();
      rerender({ friendsOnly: false, debounceMs: 10000 });
      expect(result.current.data).toBeNull();
      expect(mockDispatch).toHaveBeenCalledWith({ type: 'discovery/setPoints', payload: [] });
      expect(mockPostJson).toHaveBeenCalledTimes(1);
      mockPostJson.mockResolvedValueOnce({ ...snapshot, viewportHash: 'public-snapshot' });
      act(() => result.current.refresh());
      await waitFor(() => expect(result.current.data?.viewportHash).toBe('public-snapshot'));
      expect(mockPostJson.mock.calls[1]?.[1]).not.toHaveProperty('prevViewportHash');
    } finally { unmount(); }
  });

  it('rejects a response and a queued realtime delta after token replacement before Redux changes', async () => {
    const point = { kind: 'user', id: 'old-private-point', lat: 42.5, lng: 27.5, meta: { displayName: 'QA', verification: 'none' } };
    const snapshot = { points: [point], viewportHash: 'old-snapshot', resolution: 8, generatedAt: '2026-12-04T00:00:00Z', diff: null };
    let finish!: (value: typeof snapshot) => void;
    mockPostJson.mockImplementationOnce(() => new Promise<typeof snapshot>(resolve => { finish = resolve; }));
    const { result, unmount } = renderHook(() => useDiscovery({ viewport: VIEWPORT_A, zoom: 16, debounceMs: 1 }));
    try {
      await waitFor(() => expect(mockPostJson).toHaveBeenCalledTimes(1));
      expect(mockPostJson.mock.calls[0]?.[2]).toMatchObject({ sessionGeneration: 1 });
      const subscription = mockSocket.emit.mock.calls.filter(call => call[0] === 'discovery:subscribe').at(-1);
      act(() => subscription?.[2]({ ok: true, data: { subscribed: true, viewerId: 'viewer-a' } }));
      mockDispatch.mockClear();
      mockSessionGeneration += 1;
      await act(async () => {
        finish(snapshot);
        mockHandlers.get('discovery:entity:update')?.({ point, clientGeneration: subscription?.[1]?.clientGeneration });
      });
      expect(result.current.data).toBeNull();
      expect(mockDispatch).not.toHaveBeenCalled();
      act(() => result.current.refresh());
      expect(mockPostJson).toHaveBeenCalledTimes(1);
    } finally { unmount(); }
  });

  it('clears the previous baseline and fences pending HTTP and socket results on account replacement', async () => {
    const point = { kind: 'user', id: 'old-private-point', lat: 42.5, lng: 27.5, meta: { displayName: 'QA', verification: 'none' } };
    const snapshot = { points: [point], viewportHash: 'old-snapshot', resolution: 8, generatedAt: '2026-12-04T00:00:00Z', diff: null };
    let finish!: (value: typeof snapshot) => void;
    mockPostJson.mockResolvedValueOnce(snapshot)
      .mockImplementationOnce(() => new Promise<typeof snapshot>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ ...snapshot, points: [], viewportHash: 'new-snapshot' });
    const { result, rerender, unmount } = renderHook(
      () => useDiscovery({ viewport: VIEWPORT_A, zoom: 16, debounceMs: 1 }),
    );
    try {
      await waitFor(() => expect(result.current.data?.viewportHash).toBe('old-snapshot'));
      const oldSubscription = mockSocket.emit.mock.calls.filter(call => call[0] === 'discovery:subscribe').at(-1);
      const oldGeneration = oldSubscription?.[1]?.clientGeneration;
      act(() => oldSubscription?.[2]({ ok: true, data: { subscribed: true, viewerId: 'viewer-a' } }));
      act(() => result.current.refresh());
      await waitFor(() => expect(mockPostJson).toHaveBeenCalledTimes(2));
      const oldSignal = mockPostJson.mock.calls[1]?.[2]?.signal as AbortSignal;
      mockSessionGeneration += 1;
      mockCommittedGeneration = mockSessionGeneration;
      mockViewerId = 'viewer-b';
      rerender(undefined);
      expect(oldSignal.aborted).toBe(true);
      expect(result.current.data).toBeNull();
      expect(mockDispatch).toHaveBeenCalledWith({ type: 'discovery/setPoints', payload: [] });
      await waitFor(() => expect(result.current.data?.viewportHash).toBe('new-snapshot'));
      expect(mockPostJson.mock.calls[2]?.[1]).not.toHaveProperty('prevViewportHash');
      expect(mockPostJson.mock.calls[2]?.[2]).toMatchObject({ sessionGeneration: 2 });
      mockDispatch.mockClear();
      await act(async () => {
        finish(snapshot);
        mockHandlers.get('discovery:entity:update')?.({ point, clientGeneration: oldGeneration });
      });
      expect(result.current.data?.viewportHash).toBe('new-snapshot');
      expect(mockDispatch).not.toHaveBeenCalled();
      mockViewerId = null;
      rerender(undefined);
      expect(result.current.data).toBeNull();
      act(() => result.current.refresh());
      expect(mockPostJson).toHaveBeenCalledTimes(3);
    } finally { unmount(); }
  });
});
