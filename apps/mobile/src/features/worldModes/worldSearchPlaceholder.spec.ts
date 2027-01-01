import { resolveWorldSearchPlaceholder } from './worldSearchPlaceholder';

describe('World-aware map search placeholder (W2-9)', () => {
  it('respects manual lenses over a conflicting discovery World', () => {
    expect(resolveWorldSearchPlaceholder('bazaar', 'experiences')).toBe('Search events');
    expect(resolveWorldSearchPlaceholder('nocturne', 'opportunities')).toBe('Search listings');
    expect(resolveWorldSearchPlaceholder('pathfinder', 'custom')).toBe('Search nearby');
    expect(resolveWorldSearchPlaceholder(null, 'experiences')).toBe('Search nearby');
  });

  it.each([
    ['pathfinder', 'Search places'],
    ['nocturne', 'Search events and venues'],
    ['bazaar', 'Search listings'],
    ['architect', 'Search events'],
    ['diplomat', 'Search communities'],
    ['vanguard', 'Search challenges'],
    ['sanctuary', 'Search calm places'],
  ] as const)('uses contextual copy for %s', (worldId, expected) => {
    expect(resolveWorldSearchPlaceholder(worldId)).toBe(expected);
  });

  it.each(['nexus', 'noir', 'profiler'] as const)(
    'keeps a neutral hint for %s',
    (worldId) => expect(resolveWorldSearchPlaceholder(worldId)).toBe('Search nearby'),
  );

  it('falls back to a neutral hint when no account-scoped World is active', () => {
    expect(resolveWorldSearchPlaceholder(null)).toBe('Search nearby');
  });
});
