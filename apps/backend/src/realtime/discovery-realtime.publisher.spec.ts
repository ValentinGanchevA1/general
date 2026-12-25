import type { DiscoveryEntityUpsertEvent, DiscoveryPoint } from '@g88/shared';

import type { DiscoveryMutationBusService } from './discovery-mutation-bus.service';
import { DiscoveryRealtimePublisher } from './discovery-realtime.publisher';
import type { RealtimeEmitterService } from './realtime-emitter.service';
import type { DiscoveryEntityResolver } from '../modules/discovery/discovery-entity-resolver.service';
import type { DiscoverySubscriptionStore } from './discovery-subscription.store';

const context = {
  viewport: {
    ne: { lat: 43.3, lng: 28.1 },
    sw: { lat: 43.1, lng: 27.8 },
  },
  zoom: 16,
  kinds: ['user'] as const,
};

const userPoint: DiscoveryPoint = {
  kind: 'user',
  id: 'nearby-user',
  lat: 43.2,
  lng: 27.9,
  meta: {
    displayName: 'Nearby user',
    avatarUrl: null,
    verification: 'none',
    online: false,
    lastSeenAt: null,
  },
};

describe('DiscoveryRealtimePublisher', () => {
  const createPublisher = (resolvedPoint: DiscoveryPoint | null = null) => {
    const emit = jest.fn();
    const to = jest.fn(() => ({ emit }));
    const realtime = { to } as unknown as RealtimeEmitterService;
    const resolveForViewer = jest.fn().mockResolvedValue(resolvedPoint);
    const resolver = { resolveForViewer } as unknown as DiscoveryEntityResolver;
    const active = new Map<string, { socketId: string; viewerId: string; query: typeof context }>();
    const candidatesForEntity = jest.fn().mockReturnValue([]);
    const get = jest.fn((socketId: string) => active.get(socketId) ?? null);
    const subscriptions = {
      candidatesForEntity: (...args: unknown[]) => {
        const candidates = candidatesForEntity(...args);
        for (const candidate of candidates) active.set(candidate.socketId, candidate);
        return candidates;
      },
      get,
    } as unknown as DiscoverySubscriptionStore;
    const publish = jest.fn().mockResolvedValue(undefined);
    let handler: ((mutation: Parameters<DiscoveryMutationBusService['publish']>[0]) => Promise<void>) | null = null;
    const setHandler = jest.fn((nextHandler) => {
      handler = nextHandler;
    });
    const mutationBus = { publish, setHandler } as unknown as DiscoveryMutationBusService;
    const publisher = new DiscoveryRealtimePublisher(realtime, resolver, subscriptions, mutationBus);
    publisher.onModuleInit();
    return {
      publisher,
      publish,
      handler: () => handler,
      emit,
      to,
      resolveForViewer,
      candidatesForEntity,
      active,
    };
  };

  it('targets the authenticated viewer room instead of a shared cell room', () => {
    const { publisher, emit, to } = createPublisher();
    const event: DiscoveryEntityUpsertEvent = { point: userPoint };

    publisher.emitEnter('viewer-1', event);

    expect(to).toHaveBeenCalledWith('user:viewer-1');
    expect(to).not.toHaveBeenCalledWith(expect.stringMatching(/^cell:/));
    expect(emit).toHaveBeenCalledWith('discovery:entity:enter', event);
  });

  it('publishes subscriber changes to the shared mutation bus', async () => {
    const { publisher, publish } = createPublisher(userPoint);

    await publisher.publishEntityChangeToSubscribers({
      kind: 'user',
      entityId: 'nearby-user',
      location: { lat: 43.2, lng: 27.9 },
      change: 'update',
    });

    expect(publish).toHaveBeenCalledWith({
      type: 'change',
      kind: 'user',
      entityId: 'nearby-user',
      location: { lat: 43.2, lng: 27.9 },
      change: 'update',
    });
  });

  it('fans out a consumed mutation through local candidates and active context', async () => {
    const { emit, to, resolveForViewer, candidatesForEntity, handler } = createPublisher(userPoint);
    candidatesForEntity.mockReturnValueOnce([
      { socketId: 'socket-a', viewerId: 'viewer-1', query: context },
    ]);

    await handler()?.({
      type: 'change',
      kind: 'user',
      entityId: 'nearby-user',
      location: { lat: 43.2, lng: 27.9 },
      change: 'update',
    });

    expect(resolveForViewer).toHaveBeenCalledWith({
      viewerId: 'viewer-1',
      kind: 'user',
      entityId: 'nearby-user',
      context,
    });
    expect(to).toHaveBeenCalledWith('socket-a');
    expect(emit).toHaveBeenCalledWith('discovery:entity:update', { point: userPoint });
  });

  it('does not disclose an entity whose current resolved location is outside the subscribed viewport', async () => {
    const { emit, candidatesForEntity, handler } = createPublisher({ ...userPoint, lat: 44, lng: 29 });
    candidatesForEntity.mockReturnValueOnce([
      { socketId: 'socket-a', viewerId: 'viewer-1', query: { ...context, clientGeneration: 'a' } },
    ]);
    await handler()?.({ type: 'change', kind: 'user', entityId: 'nearby-user',
      location: { lat: 43.2, lng: 27.9 }, change: 'update' });
    expect(emit.mock.calls).toEqual([['discovery:invalidate', { clientGeneration: 'a' }]]);
  });

  it('never discloses an identity on leave to a candidate without prior authorized delivery', async () => {
    const { emit, candidatesForEntity, handler } = createPublisher(null);
    candidatesForEntity.mockReturnValueOnce([
      { socketId: 'socket-a', viewerId: 'viewer-1', query: context },
    ]);

    await handler()?.({
      type: 'change',
      kind: 'user',
      entityId: 'nearby-user',
      location: { lat: 43.2, lng: 27.9 },
      change: 'update',
    });

    expect(emit).not.toHaveBeenCalled();
  });

  it('routes movement leaves and updates when consumed on another instance', async () => {
    const { emit, to, resolveForViewer, candidatesForEntity, handler } = createPublisher(userPoint);
    const old = { socketId: 'socket-old', viewerId: 'viewer-old', query: { ...context, clientGeneration: 'old-1' } };
    const unknown = { socketId: 'socket-unknown', viewerId: 'viewer-unknown', query: { ...context, clientGeneration: 'unknown-1' } };
    candidatesForEntity.mockReturnValueOnce([old]);
    await handler()?.({ type: 'change', kind: 'user', entityId: 'nearby-user',
      location: { lat: 43.2, lng: 27.9 }, change: 'enter' });
    expect(emit).toHaveBeenCalledWith('discovery:entity:enter', { point: userPoint, clientGeneration: 'old-1' });
    emit.mockClear(); to.mockClear(); resolveForViewer.mockClear();
    candidatesForEntity
      .mockReturnValueOnce([old, unknown])
      .mockReturnValueOnce([{ socketId: 'socket-new', viewerId: 'viewer-new', query: context }]);

    await handler()?.({
      type: 'movement',
      kind: 'user',
      entityId: 'nearby-user',
      previousLocation: { lat: 43.2, lng: 27.9 },
      location: { lat: 43.4, lng: 28.2 },
    });

    expect(to).toHaveBeenCalledWith('socket-old');
    expect(emit).toHaveBeenCalledWith('discovery:entity:leave', { key: 'user:nearby-user', clientGeneration: 'old-1' });
    expect(to).toHaveBeenCalledWith('socket-unknown');
    expect(emit.mock.calls.filter(call => call[0] === 'discovery:invalidate')).toEqual([
      ['discovery:invalidate', { clientGeneration: 'unknown-1' }],
    ]);
    expect(emit.mock.calls.filter(call => call[0] === 'discovery:entity:leave')).toHaveLength(1);
    expect(resolveForViewer).not.toHaveBeenCalledWith(expect.objectContaining({ viewerId: 'viewer-old' }));
    expect(resolveForViewer).toHaveBeenCalledWith(expect.objectContaining({ viewerId: 'viewer-new' }));
  });

  it.each([{ label: 'replacement', replace: true }, { label: 'unsubscribe', replace: false }])(
    'drops delayed upsert after subscription $label', async ({ replace }) => {
      const { emit, resolveForViewer, candidatesForEntity, handler, active } = createPublisher(userPoint);
      const candidate = { socketId: 'socket-a', viewerId: 'viewer-1', query: context };
      candidatesForEntity.mockReturnValueOnce([candidate]);
      let complete!: (point: DiscoveryPoint | null) => void;
      resolveForViewer.mockImplementationOnce(() => new Promise<DiscoveryPoint | null>(resolve => { complete = resolve; }));
      const pending = handler()?.({ type: 'change', kind: 'user', entityId: 'nearby-user',
        location: { lat: 43.2, lng: 27.9 }, change: 'update' });
      expect(resolveForViewer).toHaveBeenCalledTimes(1);
      if (replace) active.set(candidate.socketId, { ...candidate, query: { ...context, zoom: 17 } });
      else active.delete(candidate.socketId);
      complete(userPoint);
      await pending;
      expect(emit).not.toHaveBeenCalled();
    },
  );

  it('does not transfer prior delivery history to a replacement generation', async () => {
    const { emit, resolveForViewer, candidatesForEntity, handler } = createPublisher(userPoint);
    const old = { socketId: 'socket-a', viewerId: 'viewer-1', query: { ...context, clientGeneration: 'a' } };
    const next = { ...old, query: { ...context, clientGeneration: 'b' } };
    const mutation = { type: 'change' as const, kind: 'user' as const, entityId: 'nearby-user',
      location: { lat: 43.2, lng: 27.9 }, change: 'update' as const };
    candidatesForEntity.mockReturnValueOnce([old]);
    await handler()?.(mutation);
    emit.mockClear();
    resolveForViewer.mockResolvedValueOnce(null);
    candidatesForEntity.mockReturnValueOnce([next]);
    await handler()?.(mutation);
    expect(emit.mock.calls).toEqual([['discovery:invalidate', { clientGeneration: 'b' }]]);
  });

  it('drops a delayed leave after a subscription is replaced', async () => {
    const { emit, resolveForViewer, candidatesForEntity, handler, active } = createPublisher(null);
    const candidate = { socketId: 'socket-a', viewerId: 'viewer-1', query: context };
    candidatesForEntity.mockReturnValueOnce([candidate]);
    let complete!: (point: DiscoveryPoint | null) => void;
    resolveForViewer.mockImplementationOnce(() => new Promise<DiscoveryPoint | null>(resolve => { complete = resolve; }));
    const pending = handler()?.({ type: 'change', kind: 'user', entityId: 'nearby-user',
      location: { lat: 43.2, lng: 27.9 }, change: 'update' });
    active.set(candidate.socketId, { ...candidate });
    complete(null);
    await pending;
    expect(emit).not.toHaveBeenCalled();
  });

  it.each(['denial', 'movement'] as const)(
    'does not resurrect an entity after a newer %s in the same subscription', async mode => {
      const { emit, resolveForViewer, candidatesForEntity, handler } = createPublisher(userPoint);
      const candidate = { socketId: 'socket-a', viewerId: 'viewer-1', query: { ...context, clientGeneration: 'a' } };
      const mutation = { type: 'change' as const, kind: 'user' as const, entityId: 'nearby-user',
        location: { lat: 43.2, lng: 27.9 }, change: 'update' as const };
      candidatesForEntity.mockReturnValueOnce([candidate]);
      await handler()?.(mutation);
      emit.mockClear();

      let complete!: (point: DiscoveryPoint | null) => void;
      resolveForViewer.mockImplementationOnce(() => new Promise<DiscoveryPoint | null>(resolve => { complete = resolve; }));
      candidatesForEntity.mockReturnValueOnce([candidate]);
      const pending = handler()?.(mutation);
      expect(resolveForViewer).toHaveBeenCalledTimes(2);

      if (mode === 'denial') {
        resolveForViewer.mockResolvedValueOnce(null);
        candidatesForEntity.mockReturnValueOnce([candidate]);
        await handler()?.(mutation);
      } else {
        candidatesForEntity.mockReturnValueOnce([candidate]).mockReturnValueOnce([]);
        await handler()?.({ type: 'movement', kind: 'user', entityId: 'nearby-user',
          previousLocation: mutation.location, location: { lat: 44, lng: 29 } });
      }
      expect(emit.mock.calls).toEqual([['discovery:entity:leave', { key: 'user:nearby-user', clientGeneration: 'a' }]]);
      complete(userPoint);
      await pending;
      expect(emit).toHaveBeenCalledTimes(1);
    },
  );

  it('emits canonical leave keys to the viewer room', () => {
    const { publisher, emit, to } = createPublisher();

    publisher.emitLeave('viewer-2', { key: 'listing:listing-1' });

    expect(to).toHaveBeenCalledWith('user:viewer-2');
    expect(emit).toHaveBeenCalledWith('discovery:entity:leave', { key: 'listing:listing-1' });
  });
});
