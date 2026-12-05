import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probe, targets } from './probe-public-doc-urls.mjs';

const target = targets[0];
function response(status, location) {
  return new Response(null, { status, headers: location ? { location } : {} });
}
test('records redirect chain and terminal status without redirect queries', async () => {
  const seen = [];
  const result = await probe(target, async (url, options) => {
    seen.push(url.href);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    return seen.length === 1 ? response(301, '/privacy/?opaque=value') : response(200);
  });
  assert.equal(result.outcome, 'reachable');
  assert.deepEqual(result.hops.map((hop) => hop.status), [301, 200]);
  assert.ok(result.hops.every((hop) => !hop.url.includes('?')));
});
test('unlisted target is never fetched', async () => {
  const result = await probe('https://example.com', () => assert.fail('unexpected request'));
  assert.equal(result.outcome, 'blocked-target');
});
test('redirect to unapproved host, HTTP, credentials or port is not followed', async () => {
  for (const location of ['https://127.0.0.1/', 'http://g88-legal.onrender.com/', 'https://name@g88-legal.onrender.com/', 'https://g88-legal.onrender.com:444/']) {
    let count = 0;
    const result = await probe(target, async () => { count++; return response(302, location); });
    assert.equal(result.outcome, 'blocked-redirect');
    assert.equal(count, 1);
  }
});
test('bounded redirect loop, missing location, transport and HTTP failure', async () => {
  assert.equal((await probe(target, async () => response(302, '/privacy'))).outcome, 'redirect-limit');
  assert.equal((await probe(target, async () => response(302))).outcome, 'missing-location');
  assert.equal((await probe(target, async () => { throw new Error('test'); })).outcome, 'transport-error');
  assert.equal((await probe(target, async () => response(404))).outcome, 'http-review');
});
