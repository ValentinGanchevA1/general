import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probe, targets } from './probe-public-doc-urls.mjs';

const target = targets[0];
const terms = targets[1];
function response(status, location) {
  return new Response(null, { status, headers: location ? { location } : {} });
}
test('records approved Terms alias redirect chain and terminal status', async () => {
  const seen = [];
  const result = await probe(terms, async (url, options) => {
    seen.push(url.href);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    return seen.length === 1 ? response(301, '/terms/') : response(200);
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
  for (const location of ['https://127.0.0.1/', 'http://g88-legal.onrender.com/', 'https://name@g88-legal.onrender.com/', 'https://g88-legal.onrender.com:444/', '/privacy?opaque=value', '/terms', '/admin', '/privacy#fragment', 'https://g88-legal.onrender.com.evil.example/privacy']) {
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

test('only explicit Google language alias can redirect to its canonical URL', async () => {
  const language = targets.find((value) => value.endsWith('?hl=en'));
  let count = 0;
  const result = await probe(language, async () =>
    ++count === 1 ? response(302, language.slice(0, -6)) : response(200));
  assert.equal(result.outcome, 'reachable');
  assert.equal(count, 2);
});
test('unapproved redirect query is not logged or requested', async () => {
  let count = 0;
  const result = await probe(target, async () => { count++; return response(302, '/privacy?opaque=value'); });
  assert.equal(count, 1);
  assert.equal(result.outcome, 'blocked-redirect');
  assert.ok(!JSON.stringify(result).includes('opaque'));
});
