import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { requiresPublicLegalGate, validateProductionLegalUrls } from './legal-url-gate.mjs';

const privacyUrl = 'https://g88-legal.onrender.com/privacy';
const termsUrl = 'https://g88-legal.onrender.com/terms';

test('closed and internal tracks retain existing gate behavior', () => {
  assert.deepEqual(
    validateProductionLegalUrls({
      track: 'alpha',
      privacyUrl,
      termsUrl: privacyUrl,
    }),
    { required: false },
  );
  for (const track of ['alpha', 'internal', 'qa', 'custom-closed', 'wear:qa', '']) {
    assert.equal(requiresPublicLegalGate(track), false, track);
  }
});

test('Open testing beta and Production require distinct HTTPS legal URLs', () => {
  for (const track of ['beta', ' BETA ', 'production', 'wear:beta', 'wear:production']) {
    assert.equal(requiresPublicLegalGate(track), true, track);
    assert.deepEqual(validateProductionLegalUrls({ track, privacyUrl, termsUrl }), { required: true });
    assert.throws(() => validateProductionLegalUrls({ track, privacyUrl, termsUrl: privacyUrl }), /Terms of Service still resolves/);
    assert.throws(() => validateProductionLegalUrls({ track, privacyUrl, termsUrl: 'http://example.test/terms' }), /must use HTTPS/);
  }
});

test('public-track CLI fails before network when approved Terms metadata is absent', () => {
  const script = fileURLToPath(new URL('./check-production-legal-urls.mjs', import.meta.url));
  for (const track of ['beta', 'production', 'wear:beta']) {
    const result = spawnSync(process.execPath, [script], {
      env: { NEXA_PLAY_TRACK: track, NEXUS_TERMS_VERSION: '', NEXUS_TERMS_SHA256: '' },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, track);
    assert.match(result.stderr, /NEXUS_TERMS_VERSION/);
  }
});

test('production fails when Terms still resolves to Privacy', () => {
  assert.throws(
    () =>
      validateProductionLegalUrls({
        track: 'production',
        privacyUrl,
        termsUrl: privacyUrl,
      }),
    /Terms of Service still resolves to the Privacy Policy/,
  );
});

test('production fails when a legal URL is not HTTPS', () => {
  assert.throws(
    () =>
      validateProductionLegalUrls({
        track: 'production',
        privacyUrl,
        termsUrl: 'http://g88-legal.onrender.com/terms',
      }),
    /TERMS_OF_SERVICE_URL must use HTTPS/,
  );
});

test('production fails when a legal URL is malformed', () => {
  assert.throws(
    () =>
      validateProductionLegalUrls({
        track: 'production',
        privacyUrl,
        termsUrl: 'not-a-url',
      }),
    /TERMS_OF_SERVICE_URL must be a valid URL/,
  );
});

test('production accepts distinct HTTPS Privacy and Terms URLs', () => {
  assert.deepEqual(
    validateProductionLegalUrls({
      track: 'production',
      privacyUrl,
      termsUrl,
    }),
    { required: true },
  );
});
