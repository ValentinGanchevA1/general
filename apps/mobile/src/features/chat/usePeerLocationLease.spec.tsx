import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { LocationShareSession } from '@g88/shared';
import { usePeerLocationLease, PEER_LOCATION_LEASE_MS } from './usePeerLocationLease';
import type { useSocket } from '@/realtime/useSocket';

const mockGetJson = jest.fn();
jest.mock('@/api/client', () => ({ getJson: (...args: unknown[]) => mockGetJson(...args) }));
const handlers = new Map<string, (event: unknown) => void>();
const on = ((name: string, handler: (event: unknown) => void) => {
  handlers.set(name, handler);
  return () => { if (handlers.get(name) === handler) handlers.delete(name); };
}) as ReturnType<typeof useSocket>['on'];

const fixture: LocationShareSession = {
  id: 's1', conversationId: 'c1', sharerId: 'peer', status: 'active', duration: 'until_off',
  startedAt: '2026-12-04T00:00:00Z', lastUpdatedAt: '2026-12-04T00:00:00Z',
  endsAt: null, lastLocation: { lat: 43.2, lng: 27.9 },
};
const settle = async () => { await act(async () => { await Promise.resolve(); }); };

describe('receiver live location lease', () => {
  const previous = AppState.currentState;
  beforeEach(() => {
    jest.useFakeTimers();
    AppState.currentState = 'active';
    handlers.clear();
    mockGetJson.mockReset();
  });
  afterEach(() => {
    AppState.currentState = previous;
    jest.useRealTimers();
  });

  it('uses REST only; a socket start cannot populate coordinates without authorization', async () => {
    mockGetJson.mockResolvedValue(null);
    const h = renderHook(() => usePeerLocationLease('c1','viewer',true,true,on));
    await settle();
    act(() => handlers.get('location:share:started')?.({ session:fixture }));
    expect(h.result.current.session).toBeNull();
    expect(h.result.current.getCurrentSession()).toBeNull();
    h.unmount();
  });

  it('rejects invalid expiry timestamps without revealing coordinates', async () => {
    mockGetJson.mockResolvedValue({ ...fixture, endsAt: 'invalid-date' });
    const h = renderHook(() => usePeerLocationLease('c1','viewer',true,true,on));
    try {
      await settle();
      expect(h.result.current.session).toBeNull();
      expect(h.result.current.getCurrentSession()).toBeNull();
    } finally { h.unmount(); }
  });

  it('clears a missed terminal hint on the next authorized poll', async () => {
    mockGetJson.mockResolvedValueOnce(fixture).mockResolvedValueOnce(null);
    const h = renderHook(() => usePeerLocationLease('c1','viewer',true,true,on));
    await settle();
    expect(h.result.current.session).toEqual(fixture);
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(h.result.current.session).toBeNull();
    expect(h.result.current.getCurrentSession()).toBeNull();
    h.unmount();
  });

  it('expires from request start even while a refresh is stuck', async () => {
    mockGetJson.mockResolvedValueOnce(fixture).mockImplementation(() => new Promise<never>(() => undefined));
    const h = renderHook(() => usePeerLocationLease('c1','viewer',true,true,on));
    await settle();
    expect(h.result.current.session).toEqual(fixture);
    await act(async () => { jest.advanceTimersByTime(PEER_LOCATION_LEASE_MS); });
    expect(h.result.current.session).toBeNull();
    expect(h.result.current.getCurrentSession()).toBeNull();
    h.unmount();
  });

  it('fences a delayed REST result after an ended event', async () => {
    let finish!: (value: LocationShareSession) => void;
    mockGetJson.mockImplementationOnce(() => new Promise<LocationShareSession>(resolve => { finish=resolve; }));
    const h = renderHook(() => usePeerLocationLease('c1','viewer',true,true,on));
    act(() => handlers.get('location:share:ended')?.({conversationId:'c1',sessionId:'s1'}));
    await act(async () => { finish(fixture); });
    expect(h.result.current.session).toBeNull();
    h.unmount();
  });

  it('clears on disconnect and denies a previous identity response after replacement', async () => {
    mockGetJson.mockResolvedValueOnce(fixture);
    const h = renderHook(({ connected,viewer }: {connected:boolean;viewer:string}) =>
      usePeerLocationLease('c1',viewer,true,connected,on), {initialProps:{connected:true,viewer:'viewer'}});
    await settle();
    expect(h.result.current.session).toEqual(fixture);
    h.rerender({connected:false,viewer:'viewer'});
    expect(h.result.current.session).toBeNull();
    let finish!: (value:LocationShareSession) => void;
    mockGetJson.mockImplementationOnce(() => new Promise<LocationShareSession>(resolve => {finish=resolve;}));
    mockGetJson.mockRejectedValueOnce(new Error('denied'));
    h.rerender({connected:true,viewer:'viewer'});
    h.rerender({connected:true,viewer:'replacement'});
    await act(async () => { finish(fixture); });
    expect(h.result.current.session).toBeNull();
    h.unmount();
  });
});
