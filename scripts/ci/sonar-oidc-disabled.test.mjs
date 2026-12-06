import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../../.github/workflows/sonarcloud.yml', import.meta.url), 'utf8');
const autoProperties = readFileSync(new URL('../../.sonarcloud.properties', import.meta.url), 'utf8');
const marker = '\n  sonarqube-scanner:\n';
const gate = '    if: ' + '$' + '{{ false }}';
const reportName = 'nexus-sonar-preflight-lcov-' + '$' + '{{ github.event.pull_request.head.sha }}';

function splitWorkflow(input) {
  const parts = input.split(marker);
  assert.equal(parts.length, 2, 'expected exactly one scanner job');
  const sections = input.split('\njobs:\n');
  assert.equal(sections.length, 2, 'expected exactly one jobs section');
  assert.deepEqual(sections[0].match(/^  [a-z][a-z0-9_-]*:$/gm), [
    '  pull_request:',
  ], 'unexpected trigger section');
  assert.deepEqual(sections[1].match(/^  [a-z][a-z0-9_-]*:$/gm), [
    '  analysis-preflight:', '  sonarqube-scanner:',
  ], 'unexpected job section');
  return { preflight: parts[0], scanner: parts[1] };
}

function assertDormant(input) {
  const { preflight, scanner } = splitWorkflow(input);
  assert.deepEqual(scanner.match(/^    if:.*$/gm), [gate], 'scanner interlock must remain literal false');
  assert.match(scanner, /^    needs: analysis-preflight$/m);
  assert.match(input, /^permissions:\n  contents: read\n\njobs:/m, 'global permissions must remain read-only');
  assert.doesNotMatch(preflight, /id-token:|SonarSource\/sonarqube-|SONAR_TOKEN:/, 'preflight must not authenticate');
  assert.deepEqual(input.match(/^\s+id-token:.*$/gm), ['      id-token: write']);
  assert.match(scanner, /^    permissions:\n      contents: read\n      id-token: write\n    steps:$/m);
  assert.doesNotMatch(input, /secrets\.|pull_request_target:|workflow_dispatch:|workflow_call:|^  push:|continue-on-error:/m);
  assert.match(preflight, /^    if: github\.event\.pull_request\.head\.repo\.full_name == github\.repository && github\.head_ref == 'ci\/sonar-vii-analysis-preflight'$/m);
}

test('scanner has an unconditional false interlock and isolated OIDC permissions', () => {
  assertDormant(workflow);
});

test('guard rejects removed or externally controlled interlocks', () => {
  assertDormant(workflow);
  assert.throws(() => assertDormant(workflow.replace(gate + '\n', '')), /scanner interlock must remain literal false/);
  assert.throws(() => assertDormant(workflow.replace(gate, '    if: true')), /scanner interlock must remain literal false/);
  assert.throws(() => assertDormant(workflow.replace(gate, '    if: ' + '$' + '{{ vars.SONAR_ENABLED }}')), /scanner interlock must remain literal false/);
});

test('guard rejects OIDC permission or authentication outside scanner', () => {
  assertDormant(workflow);
  assert.throws(() => assertDormant(workflow.replace('  contents: read\n\njobs:', '  contents: read\n  id-token: write\n\njobs:')), /global permissions must remain read-only/);
  assert.throws(() => assertDormant(workflow.replace('      - name: Backend coverage', '      - uses: SonarSource/sonarqube-auth-action@v1\n      - name: Backend coverage')), /preflight must not authenticate/);
});

test('all actions have immutable SHA references and official scanner pins match', () => {
  const uses = [...workflow.matchAll(/^\s+(?:- )?uses: ([^\s#]+)/gm)].map((match) => match[1]);
  assert.ok(uses.length >= 10);
  for (const action of uses) assert.match(action, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/);
  const { scanner } = splitWorkflow(workflow);
  assert.ok(scanner.includes('SonarSource/sonarqube-auth-action@b372e2c2930aadfcc4f4399446da1e12772709ad'));
  assert.ok(scanner.includes('SonarSource/sonarqube-scan-action@70bad232163b09d998ea0707ee80c0ec80798c16'));
  assert.ok(scanner.includes("skipSignatureVerification: 'false'"));
});

test('credential is project-scoped, not globally exported, and only passed to scanner', () => {
  const { scanner } = splitWorkflow(workflow);
  assert.match(scanner, /id: sonar-auth/);
  assert.match(scanner, /project-key: ValentinGanchevA1_general/);
  assert.match(scanner, /export-env: 'false'/);
  assert.equal((scanner.match(/SONAR_TOKEN:/g) || []).length, 1);
  assert.ok(scanner.includes('SONAR_TOKEN: ' + '$' + '{{ steps.sonar-auth.outputs.sonar-token }}'));
  assert.ok(scanner.indexOf('id: sonar-auth') < scanner.indexOf('SONAR_TOKEN:'));
});

test('coverage handoff is same-run exact-head with digest verification', () => {
  const { preflight, scanner } = splitWorkflow(workflow);
  assert.equal(preflight.split(reportName).length - 1, 2);
  assert.equal(scanner.split(reportName).length - 1, 1);
  assert.equal((workflow.match(/digest-mismatch: error/g) || []).length, 2);
  assert.doesNotMatch(workflow, /^\s+(run-id|github-token|artifact-ids|pattern):/m);
  assert.ok(preflight.includes('cmp apps/backend/coverage/lcov.sonar.info'));
  assert.ok(preflight.includes('cmp apps/mobile/coverage/lcov.sonar.info'));
  assert.ok(scanner.includes('-Dsonar.javascript.lcov.reportPaths=apps/backend/coverage/lcov.sonar.info,apps/mobile/coverage/lcov.sonar.info'));
});

test('scanner keeps root scope and exact existing CPD policy without narrowing analysis', () => {
  const { scanner } = splitWorkflow(workflow);
  const cpdLine = autoProperties.split('\n').find((line) => line.startsWith('sonar.cpd.exclusions='));
  assert.ok(cpdLine);
  assert.ok(scanner.includes('-D' + cpdLine));
  assert.equal((scanner.match(/-Dsonar\.cpd\.exclusions=/g) || []).length, 1);
  assert.doesNotMatch(scanner, /-Dsonar\.(?:sources|tests|inclusions|exclusions|test\.inclusions|test\.exclusions|coverage\.exclusions)=/);
  assert.match(scanner, /projectBaseDir: \./);
  assert.match(scanner, /-Dsonar\.qualitygate\.wait=true/);
});

test('both checkouts use exact PR head with full history and no persisted credentials', () => {
  const ref = 'ref: ' + '$' + '{{ github.event.pull_request.head.sha }}';
  assert.equal(workflow.split(ref).length - 1, 2);
  assert.equal((workflow.match(/fetch-depth: 0/g) || []).length, 2);
  assert.equal((workflow.match(/persist-credentials: false/g) || []).length, 2);
});

test('guard rejects unexpected trigger and job keys, including underscore names', () => {
  assertDormant(workflow);
  assert.throws(() => assertDormant(workflow.replace('  pull_request:\n', '  extra_event:\n    types: [opened]\n  pull_request:\n')), /unexpected trigger section/);
  assert.throws(() => assertDormant(workflow.replace('  analysis-preflight:\n', '  extra_job:\n    runs-on: ubuntu-latest\n  analysis-preflight:\n')), /unexpected job section/);
});

test('configuration enumeration separates all tracked paths from selected configs and fails closed', () => {
  const { preflight } = splitWorkflow(workflow);
  assert.ok(preflight.includes('/usr/bin/git ls-files --cached -z > "$RUNNER_TEMP/nexus-sonar-tracked-files"'));
  assert.ok(preflight.includes("/usr/bin/git ls-files --cached -z -- ':(glob)**/tsconfig*.json' > \"$RUNNER_TEMP/nexus-sonar-tsconfigs\""));
  assert.match(preflight, /case "\$config" in\n\s+tsconfig\*\.json\|\*\/tsconfig\*\.json\)\n[\s\S]+?\n\s+\*\)\n\s+printf 'Unexpected TypeScript configuration path: %q\\n' "\$config" >&2\n\s+exit 1\n\s+;;\n\s+esac\n\s+done < "\$RUNNER_TEMP\/nexus-sonar-tsconfigs"/u);
  assert.ok(preflight.includes('test "$count" -ge 6'));
  assert.ok(preflight.includes('node scripts/ci/sonar-lcov-preflight.mjs < "$RUNNER_TEMP/nexus-sonar-tracked-files"'));
});
