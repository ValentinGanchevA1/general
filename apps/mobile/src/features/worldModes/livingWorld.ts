import type { WorldModeId } from './worldModes';
import { worldModePalettes } from '@/theme/worldModePalettes';

export type DayPhase = 'Dawn' | 'Day' | 'Dusk' | 'Night';

export function phaseAt(hour: number): DayPhase {
  if (hour < 5 || hour >= 21) return 'Night';
  if (hour < 9) return 'Dawn';
  return hour < 17 ? 'Day' : 'Dusk';
}

export const skies = {
  Dawn: { tint: '#FFC49E', icon: 'weather-sunset-up', drift: -12 },
  Day: { tint: '#8DDFFF', icon: 'white-balance-sunny', drift: 6 },
  Dusk: { tint: '#FF99AE', icon: 'weather-sunset-down', drift: 12 },
  Night: { tint: '#9582EC', icon: 'weather-night', drift: -5 },
} as const;

export const worldHomes = {
  nexus: { title: 'Explore nearby', destination: 'Discover' },
  noir: { title: 'Catch up with friends', destination: 'FriendsList' },
  profiler: { title: 'Refine your profile', destination: 'ProfileEdit' },
  pathfinder: { title: 'Revisit saved places', destination: 'SavedPlaces' },
  nocturne: { title: 'Find local events', destination: 'Events' },
  diplomat: { title: 'Meet new people', destination: 'Suggestions' },
  architect: { title: 'Plan an event', destination: 'EventCreate' },
  bazaar: { title: 'Browse the marketplace', destination: 'Marketplace' },
  vanguard: { title: 'Choose a challenge', destination: 'Challenges' },
  sanctuary: { title: 'Return to a favorite place', destination: 'SavedPlaces' },
} as const satisfies Record<WorldModeId, { title: string; destination: string }>;

function blend(base: string, tint: string, amount: number): string {
  const channels = [1, 3, 5].map(i => {
    const a = Number.parseInt(base.slice(i, i + 2), 16);
    const b = Number.parseInt(tint.slice(i, i + 2), 16);
    return Math.round(a + (b - a) * amount).toString(16).padStart(2, '0');
  });
  return '#' + channels.join('');
}

export function worldCartography(id: WorldModeId, phase: DayPhase) {
  const { accent, secondary } = worldModePalettes[id];
  // Preserve a distinct hue even for Worlds with near-identical primary accents.
  const tint = blend(blend(accent, secondary, 0.25), skies[phase].tint, 0.3);
  return {
    road: blend('#171726', tint, 0.16),
    water: blend('#061426', secondary, 0.1),
    park: blend('#0A1715', accent, 0.08),
    outline: blend('#FFFFFF', tint, 0.55),
  };
}

export type WorldCartography = ReturnType<typeof worldCartography>;
