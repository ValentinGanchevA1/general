import {
  getDiscoveryPointKey,
  type DiscoveryDiff,
  type DiscoveryPoint,
} from '@g88/shared';

export const DISCOVERY_DIFF_FALLBACK_THRESHOLD = 0.6;

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (key, val: unknown) => {
    if (key === 'rankScore') return undefined;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return Object.keys(val as Record<string, unknown>)
        .sort((a, b) => a.localeCompare(b))
        .reduce<Record<string, unknown>>((acc, currentKey) => {
          if (currentKey === 'rankScore') return acc;
          acc[currentKey] = (val as Record<string, unknown>)[currentKey];
          return acc;
        }, {});
    }
    return val;
  });
}

/**
 * Produces an incremental discovery diff using the same canonical identity that
 * the mobile cache and renderer use. This prevents cross-domain raw-id
 * collisions (for example user:<uuid> vs event:<uuid>) from removing or
 * replacing the wrong point.
 *
 * rankScore is intentionally excluded from equality because ranking changes
 * alone do not change the public map projection of a point.
 */
export function buildDiscoveryDiff(
  previousPoints: readonly DiscoveryPoint[],
  currentPoints: readonly DiscoveryPoint[],
  fallbackThreshold = DISCOVERY_DIFF_FALLBACK_THRESHOLD,
): DiscoveryDiff | null {
  const currentByKey = new Map(
    currentPoints.map((point) => [getDiscoveryPointKey(point), point] as const),
  );
  const previousByKey = new Map(
    previousPoints.map((point) => [getDiscoveryPointKey(point), point] as const),
  );

  const removed: string[] = [];
  const added: DiscoveryPoint[] = [];
  let pureRemovedCount = 0;

  for (const [key, previousPoint] of previousByKey) {
    const currentPoint = currentByKey.get(key);
    if (!currentPoint) {
      removed.push(key);
      pureRemovedCount += 1;
      continue;
    }

    if (canonicalJson(previousPoint) !== canonicalJson(currentPoint)) {
      removed.push(key);
      added.push(currentPoint);
    }
  }

  for (const [key, currentPoint] of currentByKey) {
    if (!previousByKey.has(key)) added.push(currentPoint);
  }

  if (
    previousPoints.length > 0 &&
    pureRemovedCount / previousPoints.length > fallbackThreshold
  ) {
    return null;
  }

  return { added, removed };
}

/**
 * Parses a Redis discovery snapshot and delegates identity/equality semantics to
 * buildDiscoveryDiff. Corrupt or non-array snapshots deliberately fall back to
 * a full response rather than attempting a partial diff from untrusted cache
 * state.
 */
export function buildDiscoveryDiffFromSnapshot(
  rawSnapshot: string,
  currentPoints: readonly DiscoveryPoint[],
  fallbackThreshold = DISCOVERY_DIFF_FALLBACK_THRESHOLD,
): DiscoveryDiff | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawSnapshot) as unknown;
  } catch {
    return null;
  }

  if (!Array.isArray(parsed) || parsed.length > 500) return null;
  const keys = new Set<string>();
  for (const point of parsed) {
    if (!isSnapshotPoint(point)) return null;
    const key = getDiscoveryPointKey(point);
    if (keys.has(key)) return null;
    keys.add(key);
  }
  return buildDiscoveryDiff(
    parsed as DiscoveryPoint[],
    currentPoints,
    fallbackThreshold,
  );
}

/** Cached rows are only a diff baseline, never an authorization source. */
function isSnapshotPoint(value: unknown): value is DiscoveryPoint {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const p = value as Record<string, unknown>;
  if (typeof p.lat !== 'number' || !Number.isFinite(p.lat) || Math.abs(p.lat) > 90
    || typeof p.lng !== 'number' || !Number.isFinite(p.lng) || Math.abs(p.lng) > 180) return false;
  if (p.kind === 'cluster') {
    return typeof p.cellId === 'string' && p.cellId.length > 0
      && typeof p.count === 'number' && Number.isSafeInteger(p.count) && p.count > 0;
  }
  return (p.kind === 'user' || p.kind === 'event' || p.kind === 'listing')
    && typeof p.id === 'string' && p.id.length > 0
    && typeof p.meta === 'object' && p.meta !== null && !Array.isArray(p.meta);
}
