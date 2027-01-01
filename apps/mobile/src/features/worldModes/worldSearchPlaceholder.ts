import type { NexaSpatialLens } from '@/features/map/nexaSpatialLens.store';
import type { WorldModeId } from './worldModes';

const WORLD_SEARCH_PLACEHOLDERS: Partial<Record<WorldModeId, string>> = {
  pathfinder: 'Search places',
  nocturne: 'Search events and venues',
  bazaar: 'Search listings',
  architect: 'Search events',
  diplomat: 'Search communities',
  vanguard: 'Search challenges',
  sanctuary: 'Search calm places',
};

/** Copy-only hint: does not apply a lens, filter, query or access policy. */
export function resolveWorldSearchPlaceholder(id: WorldModeId | null, lens: NexaSpatialLens = 'map'): string {
  if (id == null || id === 'nexus' || lens === 'custom') return 'Search nearby';
  if (lens === 'experiences') return id === 'nocturne' ? 'Search events and venues' : 'Search events';
  if (lens === 'opportunities') return 'Search listings';
  return WORLD_SEARCH_PLACEHOLDERS[id] ?? 'Search nearby';
}
