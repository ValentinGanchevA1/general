'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { safeCount, safeStatus } = require('./qa-safe-log.cjs');

test('numeric diagnostic fields never coerce untrusted values', () => {
  for (const value of ['200', '200\n::error::token', {}, null, undefined, Infinity, NaN, -1, 1.5, { toString() { throw new Error('coercion'); } }]) {
    assert.equal(safeCount(value), 'unavailable');
    assert.equal(safeStatus(value), 'unavailable');
  }
  assert.equal(safeCount(0), 0);
  assert.equal(safeCount(42), 42);
  assert.equal(safeStatus(401), 401);
  assert.equal(safeStatus(600), 'unavailable');
});
test('operational scripts do not log remote bodies or account identifiers', () => {
  const sources = ['../apps/backend/scripts/approve-id-verification.mjs', 'test-gamification.cjs', 'test-geofence-push.cjs']
    .map(file => fs.readFileSync(path.join(__dirname, file), 'utf8'));
  for (const source of sources) {
    for (const line of source.split('\n').filter(line => /console\.(?:log|error|warn)\(/.test(line))) {
      // Ignore fixed quoted message text; inspect executable interpolation and arguments.
      const expressions = line.replace(/'[^']*'|"[^"]*"/g, '');
      assert.doesNotMatch(expressions, /\b(?:login|result|email|userId|displayName|cellId|body|message|password|token)\s*(?:[.,?}\)])/i);
      assert.doesNotMatch(line, /\.data\b|JSON\.stringify|\bdetail\b/);
    }
  }
});
