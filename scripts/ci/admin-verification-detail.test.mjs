import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadVerificationDetail, reviewOnKeyDown } from '../../apps/admin/src/features/verification/components/verificationDetailActions.ts';

function fixture(getDetail) {
  const calls = [];
  return {
    calls,
    actions: {
      getDetail,
      setLoadingUserId: id => calls.push(['loading', id]),
      setSelectedVerification: value => calls.push(['selected', value]),
      setModalOpen: open => calls.push(['modal', open]),
      onError: () => calls.push(['error']),
    },
  };
}

test('success selects the requested detail and clears pending state', async () => {
  const detail = { id: 'fixture-detail' };
  const { calls, actions } = fixture(async id => {
    assert.equal(id, 'fixture-user');
    return detail;
  });
  await loadVerificationDetail('fixture-user', actions);
  assert.deepEqual(calls, [['loading', 'fixture-user'], ['selected', detail], ['modal', true], ['loading', null]]);
});

test('rejected detail requests are handled, never open the modal and clear pending state', async () => {
  const { calls, actions } = fixture(async () => { throw new Error('fixture rejection'); });
  await loadVerificationDetail('fixture-user', actions);
  assert.deepEqual(calls, [['loading', 'fixture-user'], ['error'], ['loading', null]]);
});

test('Enter and Space activate exactly once, other keys do not', () => {
  const calls = [];
  for (const key of ['Enter', ' ', 'Escape', 'Tab']) {
    reviewOnKeyDown({ key, preventDefault: () => calls.push('prevent') }, () => calls.push('review'));
  }
  assert.deepEqual(calls, ['prevent', 'review', 'prevent', 'review']);
});

test('component delegates row and keyboard review and stops nested Review propagation', () => {
  const source = readFileSync(new URL('../../apps/admin/src/features/verification/components/VerificationTable.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('onClick={() => void openDetail(summary)}'));
  assert.ok(source.includes('reviewOnKeyDown(e, () => void openDetail(summary))'));
  assert.ok(source.includes('e.stopPropagation();\n                          void openDetail(summary);'));
  assert.ok(source.includes('onClick={(e) => void copyId(e, summary.userId)}'));
});
