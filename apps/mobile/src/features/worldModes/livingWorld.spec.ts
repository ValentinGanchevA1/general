import { DARK_MAP_STYLE, LIGHT_MAP_STYLE, PROTOS_NEXUS_MAP_STYLE, resolveMapStyle } from '@/components/map/mapStyle';
import { phaseAt, worldCartography, worldHomes } from './livingWorld';
import { WORLD_MODE_IDS } from './worldModes';

it.each([
  [0, 'Night'], [4, 'Night'], [5, 'Dawn'], [8, 'Dawn'], [9, 'Day'],
  [16, 'Day'], [17, 'Dusk'], [20, 'Dusk'], [21, 'Night'], [23, 'Night'],
] as const)('maps device hour %i to %s', (hour, expected) => {
  expect(phaseAt(hour)).toBe(expected);
});

it('provides all ten homes with independent map palettes', () => {
  expect(Object.keys(worldHomes).sort()).toEqual([...WORLD_MODE_IDS].sort());
  for (const phase of ['Dawn', 'Day', 'Dusk', 'Night'] as const) {
    expect(new Set(WORLD_MODE_IDS.map(id => worldCartography(id, phase).outline)).size).toBe(10);
  }
  expect(worldCartography('noir', 'Day').road).not.toEqual(worldCartography('noir', 'Night').road);
});

it('changes only the intended dark geometry without mutating default or premium maps', () => {
  const before = JSON.stringify(DARK_MAP_STYLE);
  const palette = worldCartography('pathfinder', 'Night');
  const styled = resolveMapStyle('system', 'dark', palette);
  const changed = styled.filter((rule, index) => rule !== DARK_MAP_STYLE[index]);
  expect(changed.map(rule => rule.featureType)).toEqual(['poi.park', 'road.highway', 'water']);
  expect(JSON.stringify(DARK_MAP_STYLE)).toEqual(before);
  expect(resolveMapStyle('dark', 'dark')).toBe(DARK_MAP_STYLE);
  expect(resolveMapStyle('system', 'light', palette)).toBe(LIGHT_MAP_STYLE);
  expect(resolveMapStyle('protos-nexus', 'dark', palette)).toBe(PROTOS_NEXUS_MAP_STYLE);
});
