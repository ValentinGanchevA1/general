import { datingFeatureEnabled } from '../dating/dating-feature';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import type {
  DiscoveryPoint,
  EntityKind,
  MarketplaceDiscoverySubscriptionPayload,
  UserMeta,
} from '@g88/shared';

import { FriendsService } from '../friends/friends.service';
import { PresenceService } from '../presence/presence.service';

type DiscoverableKind = EntityKind;

interface EntityRow {
  id: string;
  kind: DiscoverableKind;
  lat: number;
  lng: number;
  meta: unknown;
  is_friend: boolean;
  allows_online: boolean;
}

const OWNER_ID_SQL = `CASE v_discoverable_entity.kind
  WHEN 'user' THEN v_discoverable_entity.id
  WHEN 'event' THEN NULLIF(v_discoverable_entity.meta->>'hostId', '')::uuid
  WHEN 'listing' THEN NULLIF(v_discoverable_entity.meta->>'sellerId', '')::uuid
  ELSE NULL
END`;

function contextAllowsKind(
  context: MarketplaceDiscoverySubscriptionPayload,
  kind: DiscoverableKind,
): boolean {
  if (context.topic !== undefined && kind === 'user') return false;
  if ((context.friendsOnly === true || context.datingOnly === true) && kind !== 'user') {
    return false;
  }
  return context.kinds === undefined || context.kinds.includes(kind);
}

function topicSql(param: string): string {
  return `AND ((kind = 'event' AND g88_slugify(meta->>'title') = ${param})
         OR (kind = 'listing' AND g88_slugify(meta->>'category') = ${param}))`;
}

function listingModeSql(param: string): string {
  return `AND (kind <> 'listing' OR COALESCE(meta->>'mode', 'sell') = ${param})`;
}

function marketplaceKindSql(param: string): string {
  return `AND (kind <> 'listing' OR (
    COALESCE(meta->>'mode', 'sell') = 'sell'
    AND COALESCE(meta->>'marketplaceKind', 'for_sale') = ${param}
  ))`;
}

/**
 * Resolves one realtime discovery entity through the viewer-facing privacy and
 * active-filter boundary. Candidate viewport/entity-zoom gating happens in the
 * subscription store; this resolver re-checks filters that require DB/social state.
 */
@Injectable()
export class DiscoveryEntityResolver {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly presence: PresenceService,
    private readonly friends: FriendsService,
  ) {}

  async resolveForViewer(params: {
    viewerId: string;
    kind: DiscoverableKind;
    entityId: string;
    context?: MarketplaceDiscoverySubscriptionPayload;
  }): Promise<DiscoveryPoint | null> {
    const context = params.context;
    if (context !== undefined && !contextAllowsKind(context, params.kind)) return null;

    const friendsOnly = context?.friendsOnly === true;
    const datingOnly = context?.datingOnly === true && !friendsOnly;
    if (datingOnly && !datingFeatureEnabled()) return null;
    let friendIds: string[] | null = null;
    if (friendsOnly) {
      friendIds = await this.friends.listFriendIds(params.viewerId);
      if (!friendIds.includes(params.entityId)) return null;
    }

    if (datingOnly) {
      const openRows = await this.db.query<Array<{ open_to_dating: boolean }>>(
        `SELECT COALESCE(open_to_dating, false) AS open_to_dating
           FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
        [params.viewerId],
      );
      if (!openRows[0]?.open_to_dating) return null;
    }

    const values: unknown[] = [params.entityId, params.kind, params.viewerId];
    let filters = '';
    const topicSlug = friendsOnly
      ? ''
      : context?.topic
        ? context.topic.replace(/^#/, '').trim().toLowerCase()
        : '';
    if (topicSlug) {
      values.push(topicSlug);
      filters += `\n          ${topicSql(`$${values.length}`)}`;
    }
    if (!friendsOnly && !datingOnly && context?.listingMode !== undefined) {
      values.push(context.listingMode);
      filters += `\n          ${listingModeSql(`$${values.length}`)}`;
    }
    if (
      !friendsOnly &&
      !datingOnly &&
      context?.listingMode !== 'buy' &&
      context?.marketplaceKind !== undefined
    ) {
      values.push(context.marketplaceKind);
      filters += `\n          ${marketplaceKindSql(`$${values.length}`)}`;
    }
    if (datingOnly) {
      filters += `\n          AND kind = 'user' AND EXISTS (
            SELECT 1 FROM users du
            JOIN users dv ON dv.id = $3
             WHERE du.id = v_discoverable_entity.id
               AND du.open_to_dating = true
               AND du.deleted_at IS NULL
               AND dv.open_to_dating = true
               AND dv.deleted_at IS NULL
               AND (COALESCE(cardinality(dv.seeking_genders), 0) = 0
                    OR du.gender IS NULL OR du.gender::text = ANY(dv.seeking_genders::text[]))
               AND (COALESCE(cardinality(du.seeking_genders), 0) = 0
                    OR dv.gender IS NULL OR dv.gender::text = ANY(du.seeking_genders::text[]))
           )`;
    }

    const readRows = () => this.db.query<EntityRow[]>(
      `SELECT id, kind,
              ST_Y(CASE WHEN kind = 'user' THEN ST_SnapToGrid(location::geometry, 0.02) ELSE location::geometry END) AS lat,
              ST_X(CASE WHEN kind = 'user' THEN ST_SnapToGrid(location::geometry, 0.02) ELSE location::geometry END) AS lng,
              meta,
              EXISTS (
                SELECT 1 FROM friendships f
                 WHERE f.user_low_id = LEAST($3::uuid, v_discoverable_entity.id)
                   AND f.user_high_id = GREATEST($3::uuid, v_discoverable_entity.id)
              ) AS is_friend,
              EXISTS (
                SELECT 1 FROM users subject
                 WHERE subject.id = v_discoverable_entity.id AND subject.deleted_at IS NULL
                   AND COALESCE(subject.friends_see_online_status, true)
              ) AS allows_online
         FROM v_discoverable_entity
        WHERE id = $1
          AND kind = $2
          AND visibility = 'public'
          AND id <> $3
          AND EXISTS (SELECT 1 FROM users viewer WHERE viewer.id = $3 AND viewer.deleted_at IS NULL)
          AND EXISTS (SELECT 1 FROM users owner WHERE owner.id = (${OWNER_ID_SQL}) AND owner.deleted_at IS NULL)
          AND NOT EXISTS (
            SELECT 1
              FROM user_blocks ub
             WHERE (ub.blocker_id = $3 AND ub.blocked_id = (${OWNER_ID_SQL}))
                OR (ub.blocker_id = (${OWNER_ID_SQL}) AND ub.blocked_id = $3)
          )${filters}
        LIMIT 1`,
      values,
    );

    const [row] = await readRows();
    if (!row) return null;

    if (datingOnly) {
      const prefRows = await this.db.query<
        Array<{ id: string; gender: string | null; seeking_genders: string[] | null }>
      >(
        `SELECT id, gender, COALESCE(seeking_genders, '{}') AS seeking_genders
           FROM users
          WHERE id = ANY($1::uuid[]) OR id = $2`,
        [[row.id], params.viewerId],
      );
      const byId = new Map(prefRows.map((preference) => [preference.id, preference]));
      const viewer = byId.get(params.viewerId);
      const candidate = byId.get(row.id);
      if (!viewer || !candidate) return null;
      const viewerSeeking = Array.isArray(viewer.seeking_genders) ? viewer.seeking_genders : [];
      const candidateSeeking = Array.isArray(candidate.seeking_genders)
        ? candidate.seeking_genders
        : [];
      if (
        viewerSeeking.length > 0 &&
        candidate.gender !== null &&
        !viewerSeeking.includes(candidate.gender)
      ) {
        return null;
      }
      if (
        candidateSeeking.length > 0 &&
        viewer.gender !== null &&
        !candidateSeeking.includes(viewer.gender)
      ) {
        return null;
      }
    }

    if (row.kind !== 'user') {
      return {
        kind: row.kind,
        id: row.id,
        lat: row.lat,
        lng: row.lng,
        meta: row.meta,
      } as DiscoveryPoint;
    }

    const resolvedFriendIds = friendIds ?? (await this.friends.listFriendIds(params.viewerId));
    const isFriend = resolvedFriendIds.includes(row.id);
    let online = false;
    let lastSeenAt: string | null = null;

    if (isFriend) {
      const allowOnline = await this.friends.listWhoAllowFriendsOnline([row.id]);
      if (allowOnline.has(row.id)) {
        const [onlineSet, lastSeen] = await Promise.all([
          this.presence.whichAreOnline([row.id]),
          this.presence.lastSeenMap([row.id]),
        ]);
        online = onlineSet.has(row.id);
        lastSeenAt = lastSeen.get(row.id) ?? null;
      }
    }

    // Resolve the entity and current friendship/preference together after
    // asynchronous presence sampling. Never reuse an earlier location/meta row.
    const [current] = await readRows();
    if (!current || current.kind !== 'user') return null;
    const currentlyFriend = current.is_friend === true;
    if (friendsOnly && !currentlyFriend) return null;
    const canReveal = isFriend && currentlyFriend && current.allows_online === true;
    const meta = current.meta as UserMeta;
    return {
      kind: 'user',
      id: current.id,
      lat: current.lat,
      lng: current.lng,
      meta: {
        ...meta,
        online: canReveal && online,
        lastSeenAt: canReveal ? lastSeenAt : null,
        isFriend: currentlyFriend,
      },
    };
  }
}
