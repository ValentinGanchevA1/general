import { PURPOSE_OPTIONS } from '../profile/goalOptions';
import { INTEREST_OPTIONS } from '../profile/interestOptions';
import { WORLD_MODE_IDS } from './worldModes';
import { suggestWorld, WORLD_FITS } from './adaptiveSuggestions';

it.each(WORLD_MODE_IDS)('supports %s through explicit activity choice', id => {
  expect(suggestWorld([id])).toEqual({ id, reasons: [WORLD_FITS[id].activity], score: 4 });
});

it.each([...INTEREST_OPTIONS])('recognizes $value as an interest', ({ value, label }) => {
  expect(suggestWorld([], [value])?.reasons).toEqual([label]);
});

it.each([...PURPOSE_OPTIONS])('recognizes $value as a purpose', ({ value, label }) => {
  expect(suggestWorld([], [], [value])?.reasons).toEqual([label]);
});

it('ignores unknown data and avoids an arbitrary fallback', () => {
  expect(suggestWorld([])).toBeNull();
  expect(suggestWorld([], ['private'], ['unknown'])).toBeNull();
});

it('prioritizes activities, breaks ties with goals then interests and counts each source once', () => {
  expect(suggestWorld(['noir'], ['running'], ['activities'])?.id).toBe('noir');
  expect(suggestWorld(['diplomat', 'vanguard'], ['running', 'running', 'fitness'], ['chat'])?.id).toBe('diplomat');
  expect(suggestWorld(['diplomat', 'vanguard'], ['running'])?.id).toBe('vanguard');
  expect(suggestWorld(['noir', 'nexus'])).toEqual(suggestWorld(['nexus', 'noir']));
});
