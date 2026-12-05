import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const source = name => readFileSync(new URL('../../apps/mobile/src/screens/' + name + '.tsx', import.meta.url), 'utf8');

test('existing event and listing expressions use the scoped numeric APIs', () => {
  assert.ok(source('EventCreateScreen').includes('Number.parseInt(capacity.trim(), 10)'));
  assert.ok(source('ListingCreateScreen').includes('Number.parseFloat(price)'));
  assert.ok(source('ListingCreateScreen').includes('Number.isNaN(n) ? Number.NaN : Math.round(n * 100)'));
  const detail = source('ListingDetailScreen');
  assert.equal(detail.split('Number.parseFloat(').length - 1, 2);
});

test('numeric input edge cases retain integer, fractional and invalid semantics', () => {
  assert.deepEqual(['12', ' 12 ', '12.5', '', 'invalid'].map(value => Number.parseInt(value, 10)), [12, 12, 12, Number.NaN, Number.NaN]);
  assert.deepEqual(['0', '12.34', '1.2.3', '', 'invalid'].map(value => {
    const n = Number.parseFloat(value);
    return Number.isNaN(n) ? Number.NaN : Math.round(n * 100);
  }), [0, 1234, 120, Number.NaN, Number.NaN]);
});
