/** Client display-cache lease only; not a server authorization grant. */
export const PRESENCE_LEASE_MS = 30_000;

export interface PresenceClock {
  wall: number;
  monotonic: number;
}

export function remainingPresenceLease(start: PresenceClock | null, now: PresenceClock): number {
  if (!start) return 0;
  const wall = now.wall - start.wall;
  const monotonic = now.monotonic - start.monotonic;
  if (!Number.isFinite(wall) || !Number.isFinite(monotonic) || wall < 0 || monotonic < 0) return 0;
  return Math.max(0, PRESENCE_LEASE_MS - Math.max(wall, monotonic));
}
