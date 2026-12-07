import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../.github/workflows/android-two-device-privacy-e2e.yml', import.meta.url), 'utf8');
test('two-device remote execution is manual master-only with explicit default-off authorization', () => {
  assert.match(source, /authorize_disposable_e2e:\s*\n[^\n]*description:[^\n]*\n\s*type: boolean\n\s*required: true\n\s*default: false/);
  const guard = source.split('  android-two-device-privacy:\n')[1].split('    steps:')[0];
  assert.ok(guard.includes("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/master' && inputs.authorize_disposable_e2e == true && vars.NEXUS_WORLDS_QA_API_HOST != ''"));
});
test('offline syntax job cannot access QA provider secrets or invoke device setup', () => {
  const offline = source.split('  offline-shell-syntax:\n')[1].split('  android-two-device-privacy:\n')[0];
  assert.match(offline, /persist-credentials: false/);
  assert.match(offline, /run: bash -n scripts\/android-two-device-privacy-e2e.sh/);
  assert.doesNotMatch(offline, /secrets\s*[.\[]|prepare|adb |gradlew|environment:/);
});
