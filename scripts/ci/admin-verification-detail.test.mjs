import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cancelVerificationDetail, createDetailRequestGate, loadVerificationDetail, reviewOnKeyDown } from '../../apps/admin/src/features/verification/components/verificationDetailActions.ts';

const target = suffix => ({ id: 'submission-' + suffix, userId: 'user-' + suffix });
const detail = suffix => ({ ...target(suffix), status: 'pending' });
const selection = (suffix, request) => ({ detail: detail(suffix), request });

function fixture(getDetail) {
  const calls = [];
  const gate = createDetailRequestGate();
  const actions = {
    getDetail,
    setLoadingUserId: id => calls.push(['loading', id]),
    setSelectedVerification: value => calls.push(['selected', value]),
    setModalOpen: open => calls.push(['modal', open]),
    onError: () => calls.push(['error']),
  };
  return { calls, gate, actions, load: value => loadVerificationDetail(value, gate, actions) };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function concurrentFixture() {
  const a = deferred();
  const b = deferred();
  const f = fixture(id => id === 'user-A' ? a.promise : b.promise);
  const first = f.load(target('A'));
  const second = f.load(target('B'));
  return { ...f, a, b, first, second };
}

test('success selects only the requested pending submission and clears loading', async () => {
  const f = fixture(async id => {
    assert.equal(id, 'user-A');
    return detail('A');
  });
  await f.load(target('A'));
  assert.deepEqual(f.calls, [['modal', false], ['selected', null], ['loading', 'user-A'], ['selected', selection('A', 1)], ['modal', true], ['loading', null]]);
});

test('current request failure is handled without opening a modal', async () => {
  const f = fixture(async () => { throw new Error('fixture rejection'); });
  await f.load(target('A'));
  assert.deepEqual(f.calls, [['modal', false], ['selected', null], ['loading', 'user-A'], ['error'], ['loading', null]]);
});

test('late success cannot overwrite newer selection or clear its loading', async () => {
  const f = concurrentFixture();
  f.b.resolve(detail('B'));
  await f.second;
  const snapshot = [...f.calls];
  f.a.resolve(detail('A'));
  await f.first;
  assert.deepEqual(f.calls, snapshot);
  assert.deepEqual(f.calls.slice(-3), [['selected', selection('B', 2)], ['modal', true], ['loading', null]]);
});

test('stale rejection and finally cannot alter a newer pending request', async () => {
  const f = concurrentFixture();
  const snapshot = [...f.calls];
  f.a.reject(new Error('stale'));
  await f.first;
  assert.deepEqual(f.calls, snapshot);
  assert.deepEqual(f.calls.at(-1), ['loading', 'user-B']);
  f.b.resolve(detail('B'));
  await f.second;
  assert.deepEqual(f.calls.slice(-3), [['selected', selection('B', 2)], ['modal', true], ['loading', null]]);
});

test('old success is ignored even when the new request fails', async () => {
  const f = concurrentFixture();
  f.b.reject(new Error('current failure'));
  await f.second;
  const snapshot = [...f.calls];
  f.a.resolve(detail('A'));
  await f.first;
  assert.deepEqual(f.calls, snapshot);
  assert.deepEqual(f.calls.slice(-2), [['error'], ['loading', null]]);
});

test('explicit cancellation clears sensitive selection and prevents late modal reopening', async () => {
  const pending = deferred();
  const f = fixture(() => pending.promise);
  const load = f.load(target('A'));
  cancelVerificationDetail(f.gate, f.actions);
  const snapshot = [...f.calls];
  pending.resolve(detail('A'));
  await load;
  assert.deepEqual(f.calls, snapshot);
  assert.deepEqual(f.calls.slice(-3), [['modal', false], ['selected', null], ['loading', null]]);
});

test('unmount invalidation performs no state writes or stale error notification', async () => {
  const pending = deferred();
  const f = fixture(() => pending.promise);
  const load = f.load(target('A'));
  f.gate.invalidate();
  const snapshot = [...f.calls];
  pending.reject(new Error('after unmount'));
  await load;
  assert.deepEqual(f.calls, snapshot);
});

test('cancel then reopen the same user still fences by generation', async () => {
  const a = deferred(), b = deferred();
  let calls = 0;
  const f = fixture(() => ++calls === 1 ? a.promise : b.promise);
  const first = f.load(target('A'));
  cancelVerificationDetail(f.gate, f.actions);
  const second = f.load(target('A'));
  a.resolve(detail('A'));
  const snapshot = [...f.calls];
  await first;
  assert.deepEqual(f.calls, snapshot);
  b.resolve(detail('A'));
  await second;
  assert.deepEqual(f.calls.slice(-3), [['selected', selection('A', 3)], ['modal', true], ['loading', null]]);
});

test('wrong user, wrong submission or non-pending response fails closed', async () => {
  for (const response of [
    { ...detail('A'), userId: 'other-user' },
    { ...detail('A'), id: 'other-submission' },
    { ...detail('A'), status: 'verified' },
  ]) {
    const f = fixture(async () => response);
    await f.load(target('A'));
    assert.deepEqual(f.calls, [['modal', false], ['selected', null], ['loading', 'user-A'], ['error'], ['loading', null]]);
  }
});

test('row Enter and Space activate once; nested button, repeated and handled keys do not', () => {
  const calls = [];
  const row = {}, button = {};
  const run = (key, extra = {}) => reviewOnKeyDown({
    key, target: row, currentTarget: row, repeat: false, defaultPrevented: false,
    preventDefault: () => calls.push('prevent'), ...extra,
  }, () => calls.push('review'));
  run('Enter'); run(' '); run('Escape'); run('Tab');
  run('Enter', { target: button }); run(' ', { target: button });
  run('Enter', { repeat: true }); run(' ', { defaultPrevented: true });
  assert.deepEqual(calls, ['prevent', 'review', 'prevent', 'review']);
});

test('table wires cancellation, unmount cleanup and nested row action isolation', () => {
  const source = readFileSync(new URL('../../apps/admin/src/features/verification/components/VerificationTable.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('onClick={() => void openDetail(summary)}'));
  assert.ok(source.includes('reviewOnKeyDown(e, () => void openDetail(summary))'));
  assert.ok(source.includes('e.stopPropagation();\n                          void openDetail(summary);'));
  assert.ok(source.includes('onClick={(e) => void copyId(e, summary.userId)}'));
  assert.ok(source.includes('useLayoutEffect(() => () => requestGate.invalidate(), [requestGate])'));
  assert.ok(source.includes('onClick={cancelDetail}'));
  assert.ok(source.includes('if (!open) cancelVerificationDetail(requestGate, detailState, selectedVerification.request);'));
  assert.ok(source.includes('key={selectedVerification.request}'));
  assert.ok(source.includes('verification={selectedVerification.detail}'));
  assert.ok(source.includes('if (queueUnavailable)'));
});

test('obsolete modal close callback cannot cancel a newer pending selection', async () => {
  const b = deferred();
  const f = fixture(id => id === 'user-A' ? Promise.resolve(detail('A')) : b.promise);
  await f.load(target('A'));
  const selected = f.calls.find(call => call[0] === 'selected' && call[1] !== null)[1];
  const next = f.load(target('B'));
  const snapshot = [...f.calls];
  cancelVerificationDetail(f.gate, f.actions, selected.request);
  assert.deepEqual(f.calls, snapshot);
  b.resolve(detail('B'));
  await next;
  assert.deepEqual(f.calls.slice(-3), [['selected', selection('B', 2)], ['modal', true], ['loading', null]]);
  cancelVerificationDetail(f.gate, f.actions, 2);
  assert.deepEqual(f.calls.slice(-3), [['modal', false], ['selected', null], ['loading', null]]);
});

test('modal submission completion is guarded after forced unmount and duplicate activation', () => {
  const source = readFileSync(new URL('../../apps/admin/src/features/verification/components/VerificationDetailModal.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('useLayoutEffect(() => () => decisionGate.invalidate(), [decisionGate])'));
  assert.ok(source.includes('if (!verification || !decision || !open || submitting.current) return;'));
  assert.ok(source.includes('if (submitting.current) return;'));
  assert.ok(source.includes('if (!decisionGate.isCurrent(request)) return;'));
  assert.ok(source.includes('if (decisionGate.isCurrent(request)) toast.error'));
});
