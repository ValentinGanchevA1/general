import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { EventDetail } from '@g88/shared';
import { useEvent } from './useEvents';

const mockGetJson = jest.fn();
jest.mock('@/api/client', () => ({
  getJson: (...args: unknown[]) => mockGetJson(...args),
}));
jest.mock('@/realtime/useSocket', () => ({
  useSocket: () => ({ connected: false }),
}));
jest.mock('@/haptics/nexaInteractionFeedback', () => ({
  withNexaMutationFeedback: jest.fn(),
}));

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const detail: EventDetail = {
  id: 'event-a', hostId: 'host-a', hostDisplayName: 'Host', hostAvatarUrl: null,
  title: 'Private after revocation', coverUrl: null,
  startsAt: '2030-01-01T10:00:00Z', endsAt: null, location: { lat: 43.2, lng: 27.9 },
  capacity: null, attendeeCount: 0, visibility: 'public', myRsvp: null,
  attendees: [], description: '',
};

describe('Event detail latest-request-wins', () => {
  beforeEach(() => { mockGetJson.mockReset(); });

  it.each([401, 403, 404])('ignores a late successful GET after a newer %i denial', async (statusCode) => {
    const old = deferred<EventDetail>();
    const latest = deferred<EventDetail>();
    mockGetJson.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    const { result, unmount } = renderHook(() => useEvent('event-a'));
    act(() => result.current.refresh());
    const denial = { statusCode };
    latest.reject(denial);
    await waitFor(() => expect(result.current.error).toEqual(denial));
    expect(result.current.event).toBeNull();
    await act(async () => { old.resolve(detail); await old.promise; });
    expect(result.current.event).toBeNull();
    expect(result.current.error).toEqual(denial);
    expect(result.current.loading).toBe(false);
    expect(mockGetJson).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('invalidates old refresh callbacks and pending detail reads on unmount', async () => {
    const old = deferred<EventDetail>();
    mockGetJson.mockReturnValueOnce(old.promise);
    const { result, unmount } = renderHook(() => useEvent('event-a'));
    const refresh = result.current.refresh;
    unmount();
    refresh();
    await act(async () => { old.resolve(detail); await old.promise; });
    expect(mockGetJson).toHaveBeenCalledTimes(1);
  });

  it('does not clear loading when an older request settles while a new one is pending', async () => {
    const old = deferred<EventDetail>();
    const latest = deferred<EventDetail>();
    mockGetJson.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise).mockResolvedValue([]);
    const { result, unmount } = renderHook(() => useEvent('event-a'));
    act(() => result.current.refresh());
    await act(async () => { old.resolve(detail); await old.promise; });
    expect(result.current.loading).toBe(true);
    expect(result.current.event).toBeNull();
    latest.resolve({ ...detail, title: 'Latest' });
    await waitFor(() => expect(result.current.event?.title).toBe('Latest'));
    expect(result.current.loading).toBe(false);
    unmount();
  });
});
