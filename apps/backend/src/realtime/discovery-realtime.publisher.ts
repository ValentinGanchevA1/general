import { Injectable, OnModuleInit } from '@nestjs/common';
import type {
  DiscoveryEntityLeaveEvent,
  DiscoveryEntityUpsertEvent,
  DiscoveryPointKey,
  EntityKind,
  LatLng,
  Viewport,
} from '@g88/shared';

import { DiscoveryEntityResolver } from '../modules/discovery/discovery-entity-resolver.service';
import {
  DiscoveryMutationBusService,
  type DiscoveryMutation,
} from './discovery-mutation-bus.service';
import { RealtimeEmitterService } from './realtime-emitter.service';
import {
  type ActiveDiscoverySubscription,
  DiscoverySubscriptionStore,
} from './discovery-subscription.store';

type DiscoverableKind = EntityKind;
type DiscoveryRealtimeChange = 'enter' | 'update';

const RESOLVER_CONCURRENCY = 16;
const MAX_TRACKED_ENTITIES = 500;

function viewportContains(viewport: Viewport, point: LatLng): boolean {
  if (point.lat < viewport.sw.lat || point.lat > viewport.ne.lat) return false;
  if (viewport.sw.lng <= viewport.ne.lng) {
    return point.lng >= viewport.sw.lng && point.lng <= viewport.ne.lng;
  }
  return point.lng >= viewport.sw.lng || point.lng <= viewport.ne.lng;
}

/**
 * Emits discovery deltas only to sockets with an active matching discovery
 * subscription. Mutations are distributed through Redis so each backend
 * instance performs viewer-safe fanout against its own local subscriptions.
 */
@Injectable()
export class DiscoveryRealtimePublisher implements OnModuleInit {
  // Weak keys release history automatically when a subscription is replaced.
  private readonly delivered = new WeakMap<ActiveDiscoverySubscription, Set<DiscoveryPointKey>>();
  private readonly pendingResolutions = new WeakMap<ActiveDiscoverySubscription, Map<DiscoveryPointKey, symbol>>();

  constructor(
    private readonly realtime: RealtimeEmitterService,
    private readonly resolver: DiscoveryEntityResolver,
    private readonly subscriptions: DiscoverySubscriptionStore,
    private readonly mutationBus: DiscoveryMutationBusService,
  ) {}

  onModuleInit(): void {
    this.mutationBus.setHandler((mutation) => this.consumeMutation(mutation));
  }

  async publishEntityChange(params: {
    viewerId: string;
    kind: DiscoverableKind;
    entityId: string;
    change: DiscoveryRealtimeChange;
  }): Promise<boolean> {
    const point = await this.resolver.resolveForViewer({
      viewerId: params.viewerId,
      kind: params.kind,
      entityId: params.entityId,
    });
    if (point == null || point.kind === 'cluster') return false;

    const event: DiscoveryEntityUpsertEvent = { point };
    if (params.change === 'enter') {
      this.emitEnter(params.viewerId, event);
    } else {
      this.emitUpdate(params.viewerId, event);
    }
    return true;
  }

  async publishEntityChangeToSubscribers(params: {
    kind: DiscoverableKind;
    entityId: string;
    location: LatLng;
    change: DiscoveryRealtimeChange;
  }): Promise<number> {
    await this.mutationBus.publish({ type: 'change', ...params });
    return 0;
  }

  async publishEntityMovement(params: {
    kind: DiscoverableKind;
    entityId: string;
    previousLocation: LatLng;
    location: LatLng;
  }): Promise<number> {
    await this.mutationBus.publish({ type: 'movement', ...params });
    return 0;
  }

  emitEnter(viewerId: string, event: DiscoveryEntityUpsertEvent): void {
    this.realtime.to(this.viewerRoom(viewerId)).emit('discovery:entity:enter', event);
  }

  emitUpdate(viewerId: string, event: DiscoveryEntityUpsertEvent): void {
    this.realtime.to(this.viewerRoom(viewerId)).emit('discovery:entity:update', event);
  }

  emitLeave(viewerId: string, event: DiscoveryEntityLeaveEvent): void {
    this.realtime.to(this.viewerRoom(viewerId)).emit('discovery:entity:leave', event);
  }

  private async consumeMutation(mutation: DiscoveryMutation): Promise<void> {
    if (mutation.type === 'movement') {
      await this.publishMovementLocally(mutation);
      return;
    }

    const candidates = this.subscriptions.candidatesForEntity(mutation.kind, mutation.location);
    await this.publishToCandidates(mutation, candidates);
  }

  private async publishMovementLocally(params: {
    kind: DiscoverableKind;
    entityId: string;
    previousLocation: LatLng;
    location: LatLng;
  }): Promise<void> {
    const previousCandidates = this.subscriptions.candidatesForEntity(
      params.kind,
      params.previousLocation,
    );
    const currentCandidates = this.subscriptions.candidatesForEntity(params.kind, params.location);
    const currentSocketIds = new Set(currentCandidates.map((candidate) => candidate.socketId));
    const leaveEvent: DiscoveryEntityLeaveEvent = {
      key: `${params.kind}:${params.entityId}` as DiscoveryPointKey,
    };

    for (const candidate of previousCandidates) {
      if (!currentSocketIds.has(candidate.socketId) && this.subscriptions.get(candidate.socketId) === candidate) {
        this.emitKnownLeave(candidate, leaveEvent.key);
      }
    }

    await this.publishToCandidates(
      { ...params, change: 'update' },
      currentCandidates,
    );
  }

  private async publishToCandidates(
    params: {
      kind: DiscoverableKind;
      entityId: string;
      change: DiscoveryRealtimeChange;
    },
    candidates: readonly ActiveDiscoverySubscription[],
  ): Promise<number> {
    // Reserve all candidate tokens synchronously in Redis receive order,
    // before waiting for any resolver batch. A delayed older batch must never
    // supersede a newer denial or movement leave for the same subscription.
    const key = `${params.kind}:${params.entityId}` as DiscoveryPointKey;
    const reservations = candidates
      .filter(candidate => this.subscriptions.get(candidate.socketId) === candidate)
      .map(candidate => {
        let pending = this.pendingResolutions.get(candidate);
        if (!pending) {
          pending = new Map<DiscoveryPointKey, symbol>();
          this.pendingResolutions.set(candidate, pending);
        }
        const token = Symbol();
        pending.set(key, token);
        return { candidate, pending, token };
      });
    let published = 0;

    try {
      for (let offset = 0; offset < reservations.length; offset += RESOLVER_CONCURRENCY) {
        const batch = reservations.slice(offset, offset + RESOLVER_CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map(({ candidate, pending, token }) =>
            this.publishToCandidate(params, candidate, pending, token)),
        );
        // Await all started work, even if a resolver rejects, before releasing
        // reservations for this mutation.
        for (const result of results) {
          if (result.status === 'fulfilled') published += result.value;
        }
        const failure = results.find(result => result.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
      }
      return published;
    } finally {
      for (const { pending, token } of reservations) {
        if (pending.get(key) === token) pending.delete(key);
      }
    }
  }

  private async publishToCandidate(
    params: {
      kind: DiscoverableKind;
      entityId: string;
      change: DiscoveryRealtimeChange;
    },
    candidate: ActiveDiscoverySubscription,
    pending: Map<DiscoveryPointKey, symbol>,
    token: symbol,
  ): Promise<number> {
    // Store.set creates a new object for each subscription generation.
    // Unsubscribe, replacement and a newer received mutation invalidate work.
    const key = `${params.kind}:${params.entityId}` as DiscoveryPointKey;
    if (this.subscriptions.get(candidate.socketId) !== candidate || pending.get(key) !== token) return 0;
    try {
      const point = await this.resolver.resolveForViewer({
        viewerId: candidate.viewerId,
        kind: params.kind,
        entityId: params.entityId,
        context: candidate.query,
      });

      if (this.subscriptions.get(candidate.socketId) !== candidate || pending.get(key) !== token) return 0;
      if (point == null || point.kind === 'cluster' || !viewportContains(candidate.query.viewport, point)) {
        this.emitKnownLeave(candidate, key);
        return 0;
      }

      const event: DiscoveryEntityUpsertEvent = { point, ...this.generation(candidate) };
      if (params.change === 'enter') {
        this.emitEnterToSocket(candidate.socketId, event);
      } else {
        this.emitUpdateToSocket(candidate.socketId, event);
      }
      let known = this.delivered.get(candidate);
      if (!known) {
        known = new Set();
        this.delivered.set(candidate, known);
      }
      known.delete(key);
      known.add(key);
      if (known.size > MAX_TRACKED_ENTITIES) {
        const oldest = known.values().next().value;
        if (oldest !== undefined) known.delete(oldest);
      }
      return 1;
    } finally {
      if (pending.get(key) === token) pending.delete(key);
    }
  }

  private generation(candidate: ActiveDiscoverySubscription): { clientGeneration?: string } {
    const value = candidate.query.clientGeneration;
    return value === undefined ? {} : { clientGeneration: value };
  }

  private emitKnownLeave(candidate: ActiveDiscoverySubscription, key: DiscoveryPointKey): void {
    if (this.subscriptions.get(candidate.socketId) !== candidate) return;
    // A movement leave or newer denial must also fence an unresolved upsert.
    this.pendingResolutions.get(candidate)?.delete(key);
    if (!this.delivered.get(candidate)?.delete(key)) {
      // REST-only pins are not proof that this socket was allowed to know the
      // entity. Send only an opaque hint to generation-aware clients.
      const clientGeneration = candidate.query.clientGeneration;
      if (clientGeneration !== undefined) {
        this.realtime.to(candidate.socketId).emit('discovery:invalidate', { clientGeneration });
      }
      return;
    }
    this.emitLeaveToSocket(candidate.socketId, { key, ...this.generation(candidate) });
  }

  private emitEnterToSocket(socketId: string, event: DiscoveryEntityUpsertEvent): void {
    this.realtime.to(socketId).emit('discovery:entity:enter', event);
  }

  private emitUpdateToSocket(socketId: string, event: DiscoveryEntityUpsertEvent): void {
    this.realtime.to(socketId).emit('discovery:entity:update', event);
  }

  private emitLeaveToSocket(socketId: string, event: DiscoveryEntityLeaveEvent): void {
    this.realtime.to(socketId).emit('discovery:entity:leave', event);
  }

  private viewerRoom(viewerId: string): string {
    return `user:${viewerId}`;
  }
}
