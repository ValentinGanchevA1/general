import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { masterEvidenceAdmission } from './sonar-master-admission.mjs';
import { acquireMasterMetadata } from './sonar-master-metadata.mjs';
import { prepareMasterEvidence } from './sonar-master-evidence.mjs';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { masterCandidate, matchesMasterEvidence } from './sonar-master-continuity.mjs';
import { resolveMasterRoute } from './sonar-master-route.mjs';
import { fileURLToPath } from 'node:url';

const workflow = readFileSync(new URL('../../.github/workflows/sonarcloud.yml', import.meta.url), 'utf8');
const autoProperties = readFileSync(new URL('../../.sonarcloud.properties', import.meta.url), 'utf8');
const marker = '\n  sonarqube-scanner:\n';
const gate = '    if: ' + '$' + '{{ false }}';
const reportName = '$' + '{{ needs.candidate-routing.outputs.lcov-name }}';

function splitWorkflow(input) {
  const parts = input.split(marker);
  assert.equal(parts.length, 2, 'expected exactly one scanner job');
  const sections = input.split('\njobs:\n');
  assert.equal(sections.length, 2, 'expected exactly one jobs section');
  assert.deepEqual(sections[0].match(/^  [a-z][a-z0-9_-]*:$/gm), [
    '  push:', '  pull_request:',
  ], 'unexpected trigger section');
  assert.deepEqual(sections[1].match(/^  [a-z][a-z0-9_-]*:$/gm), [
    '  candidate-routing:', '  analysis-preflight:', '  analysis-preparation:', '  evidence-verification:', '  sonarqube-scanner:',
  ], 'unexpected job section');
  return { preflight: parts[0], scanner: parts[1] };
}

function assertDormant(input) {
  const { preflight, scanner } = splitWorkflow(input);
  assert.deepEqual(scanner.match(/^    if:.*$/gm), [gate], 'scanner interlock must remain literal false');
  assert.match(scanner, /^    needs: \[candidate-routing, analysis-preflight, analysis-preparation, evidence-verification\]$/m);
  assert.match(input, /^permissions:\n  contents: read\n\njobs:/m, 'global permissions must remain read-only');
  assert.doesNotMatch(preflight, /id-token:|SonarSource\/sonarqube-|SONAR_TOKEN:/, 'preflight must not authenticate');
  assert.deepEqual(input.match(/^\s+id-token:.*$/gm), ['      id-token: write']);
  assert.match(scanner, /^    permissions:\n      contents: read\n      id-token: write\n    steps:$/m);
  assert.doesNotMatch(input, /secrets\.|pull_request_target:|workflow_dispatch:|workflow_call:|continue-on-error:/m);
  assertRouting(input);
}

function assertRouting(input) {
  const trigger = 'on:\n  push:\n    branches: [master]\n  pull_request:\n    branches: [master]\n    types: [opened, synchronize, reopened, ready_for_review]\n\npermissions:';
  assert.ok(input.includes(trigger), 'unexpected trigger scope');
  const jobs = input.split('\njobs:\n')[1];
  assert.ok(jobs);
  const chunks = jobs.split(/\n  (?=[a-z][a-z0-9_-]*:\n)/u);
  const job = name => {
    const matches = chunks.filter(chunk => chunk.trimStart().startsWith(name + ':\n'));
    assert.equal(matches.length, 1, 'expected one job ' + name);
    return matches[0];
  };
  const routing = job('candidate-routing');
  assert.ok(routing.includes("    if: github.repository == 'ValentinGanchevA1/general' && github.repository_id == '1238636759' && ((github.event_name == 'push' && github.ref == 'refs/heads/master') || (github.event_name == 'pull_request' && github.base_ref == 'master' && github.event.pull_request.head.repo.id == 1238636759 && github.event.pull_request.head.repo.full_name == github.repository && github.head_ref == 'ci/sonar-vii-analysis-preflight'))"));
  const select = namedStep(routing, 'Validate selected event revision');
  assert.ok(select.includes('push) revision="$GITHUB_SHA" ;;'));
  assert.ok(select.includes('pull_request) revision="$PR_HEAD" ;;'));
  assert.ok(select.includes('PR_HEAD: ' + '$' + '{{ github.event.pull_request.head.sha }}'));
  assert.ok(select.includes('[[ "$revision" =~ ^[0-9a-f]{40}$ ]]'));
  assert.ok(select.includes('test "$revision" != 0000000000000000000000000000000000000000'));
  assert.ok(routing.includes('ref: ' + '$' + '{{ steps.candidate.outputs.revision }}'));
  const publish = namedStep(routing, 'Publish validated candidate route');
  assert.ok(publish.includes('test "$(/usr/bin/git rev-parse HEAD)" = "$EXPECTED_HEAD"'));
  assert.ok(publish.includes('route="$(node scripts/ci/sonar-master-route.mjs)"'));
  assert.ok(publish.includes('grep -Fxq "revision=$EXPECTED_HEAD" <<< "$route"'));
  for (const name of ['revision', 'run-id', 'run-attempt', 'lcov-name', 'context-name']) {
    assert.ok(routing.includes(name + ': ' + '$' + '{{ steps.route.outputs.' + name + ' }}'));
  }
  for (const name of ['analysis-preflight', 'analysis-preparation', 'evidence-verification', 'sonarqube-scanner']) {
    const downstream = job(name);
    assert.ok(downstream.includes('ref: ' + '$' + '{{ needs.candidate-routing.outputs.revision }}'));
    assert.ok(downstream.includes('EXPECTED_HEAD: ' + '$' + '{{ needs.candidate-routing.outputs.revision }}'));
    assert.ok(downstream.includes('ROUTE_RUN_ID: ' + '$' + '{{ needs.candidate-routing.outputs.run-id }}'));
    assert.ok(downstream.includes('ROUTE_RUN_ATTEMPT: ' + '$' + '{{ needs.candidate-routing.outputs.run-attempt }}'));
    assert.ok(downstream.includes('test "$ROUTE_RUN_ID" = "$GITHUB_RUN_ID"'));
    assert.ok(downstream.includes('test "$ROUTE_RUN_ATTEMPT" = "$GITHUB_RUN_ATTEMPT"'));
    if (name === 'analysis-preflight' || name === 'analysis-preparation') {
      assert.match(downstream, /^    needs: candidate-routing$/m);
      assert.doesNotMatch(downstream, /^    if:/m);
    }
    if (name === 'evidence-verification') {
      assert.match(downstream, /^    needs: \[candidate-routing, analysis-preflight, analysis-preparation\]$/m);
      assert.doesNotMatch(downstream, /^    if:/m);
      assert.ok(downstream.indexOf('Confirm exact evidence verifier revision and upload identity') < downstream.indexOf('Download same-run LCOV evidence'));
    }
  }
}

test('routing rejects broadened push scope and loss of exact candidate or attempt binding', () => {
  assertDormant(workflow);
  for (const [before, after] of [
    ['  push:\n    branches: [master]', '  push:\n    branches: ["**"]'],
    ["github.repository_id == '1238636759'", "github.repository_id != '1238636759'"],
    ['push) revision="$GITHUB_SHA" ;;', 'push) revision=master ;;'],
    ['ref: ' + '$' + '{{ steps.candidate.outputs.revision }}', 'ref: master'],
    ['    needs: candidate-routing', '    needs: []'],
    ['test "$ROUTE_RUN_ATTEMPT" = "$GITHUB_RUN_ATTEMPT"', 'true'],
    ['route="$(node scripts/ci/sonar-master-route.mjs)"', 'route=""'],
  ]) {
    assert.ok(workflow.includes(before));
    assert.throws(() => assertDormant(workflow.replace(before, after)));
  }
});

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

function namedStep(job, name) {
  const parts = job.split('\n      - name: ' + name + '\n');
  assert.equal(parts.length, 2, 'expected exactly one named step: ' + name);
  return parts[1].split(/\n      - (?:name:|uses:)/u)[0];
}

function assertLcovHandoff(preflight) {
  const [producers, consumer] = preflight.split('\n  evidence-verification:\n');
  assert.ok(consumer);
  const [producer, preparation] = producers.split('\n  analysis-preparation:\n');
  assert.ok(preparation);
  assert.match(consumer, /^    needs: \[candidate-routing, analysis-preflight, analysis-preparation\]$/m);
  assert.doesNotMatch(producers, /Download same-run (?:LCOV|data-only context) evidence|Download same-run data-only context/);
  assert.doesNotMatch(consumer, /actions\/upload-artifact|pnpm|SONAR_TOKEN:|id-token:/);
  assert.ok(producer.includes('backend-lcov-sha256: ' + '$' + '{{ steps.lcov-digests.outputs.backend }}'));
  assert.ok(producer.includes('mobile-lcov-sha256: ' + '$' + '{{ steps.lcov-digests.outputs.mobile }}'));
  assert.ok(producer.indexOf('id: lcov-digests') < producer.indexOf('Retain normalized coverage evidence'));
  assert.doesNotMatch(producer, /Download same-run LCOV evidence/);
  assert.ok(consumer.includes('Download same-run LCOV evidence for handoff test'));
  const verification = namedStep(consumer, 'Verify LCOV artifact round-trip');
  assert.ok(verification.includes('BACKEND_LCOV_SHA256: ' + '$' + '{{ needs.analysis-preflight.outputs.backend-lcov-sha256 }}'));
  assert.ok(verification.includes('MOBILE_LCOV_SHA256: ' + '$' + '{{ needs.analysis-preflight.outputs.mobile-lcov-sha256 }}'));
  assert.ok(verification.includes('[[ "$BACKEND_LCOV_SHA256" =~ ^[0-9a-f]{64}$ ]]'));
  assert.ok(verification.includes('[[ "$MOBILE_LCOV_SHA256" =~ ^[0-9a-f]{64}$ ]]'));
  assert.ok(verification.includes('"$BACKEND_LCOV_SHA256" "$backend" "$MOBILE_LCOV_SHA256" "$mobile" | /usr/bin/sha256sum --check --strict'));
}

test('LCOV handoff rejects removal of dependency or either digest binding', () => {
  const { preflight } = splitWorkflow(workflow);
  assertLcovHandoff(preflight);
  for (const fragment of [
    '    needs: [candidate-routing, analysis-preflight, analysis-preparation]\n',
    'BACKEND_LCOV_SHA256: ' + '$' + '{{ needs.analysis-preflight.outputs.backend-lcov-sha256 }}',
    'MOBILE_LCOV_SHA256: ' + '$' + '{{ needs.analysis-preflight.outputs.mobile-lcov-sha256 }}',
    '"$BACKEND_LCOV_SHA256" "$backend" "$MOBILE_LCOV_SHA256" "$mobile" | /usr/bin/sha256sum --check --strict',
  ]) {
    assert.throws(() => assertLcovHandoff(preflight.replace(fragment, '')));
  }
});

function assertRawZipHandoff(preflight) {
  const [producers, consumer] = preflight.split('\n  evidence-verification:\n');
  assert.ok(consumer);
  const binding = (value) => '$' + '{{ ' + value + ' }}';
  for (const [prefix, upload] of [['lcov', 'lcov-upload'], ['context', 'context-upload']]) {
    assert.ok(producers.includes(prefix + '-artifact-id: ' + binding('steps.' + upload + '.outputs.artifact-id')));
    assert.ok(producers.includes(prefix + '-archive-sha256: ' + binding('steps.' + upload + '.outputs.artifact-digest')));
  }
  assert.deepEqual(preflight.match(/^\s+artifact-ids:.*$/gm)?.map(line => line.trim()), [
    'artifact-ids: ' + binding('needs.analysis-preflight.outputs.lcov-artifact-id'),
    'artifact-ids: ' + binding('needs.analysis-preparation.outputs.context-artifact-id'),
  ]);
  assert.equal((consumer.match(/skip-decompress: true/g) || []).length, 2);


  const raw = namedStep(consumer, 'Validate actual GitHub ZIPs with strict extractor');
  assert.ok(raw.includes('CONTEXT_ARCHIVE_SHA256: ' + binding('needs.analysis-preparation.outputs.context-archive-sha256')));
  assert.ok(raw.includes('LCOV_ARCHIVE_SHA256: ' + binding('needs.analysis-preflight.outputs.lcov-archive-sha256')));
  assert.ok(raw.includes('BACKEND_LCOV_SHA256: ' + binding('needs.analysis-preflight.outputs.backend-lcov-sha256')));
  assert.ok(raw.includes('MOBILE_LCOV_SHA256: ' + binding('needs.analysis-preflight.outputs.mobile-lcov-sha256')));
  assert.ok(raw.includes('EXPECTED_CONTEXT_SHA256: ' + binding('needs.analysis-preparation.outputs.context-sha256')));
  assert.ok(consumer.includes('test "$LCOV_ID" != "$CONTEXT_ID"'));
  assert.ok(consumer.includes('test "$(/usr/bin/git rev-parse HEAD)" = "$EXPECTED_HEAD"'));
  assert.ok(consumer.includes('test "${#lcov[@]}" -eq 1 && test "${#context[@]}" -eq 1 || exit 1'));
  assert.ok(consumer.includes('test -f "${lcov[0]}" && test ! -L "${lcov[0]}" || exit 1'));
  assert.ok(consumer.includes('test -f "${context[0]}" && test ! -L "${context[0]}" || exit 1'));
  assert.ok(consumer.includes('/usr/bin/python3 -I -B "$GITHUB_WORKSPACE/scripts/ci/sonar_master_evidence_zip.py"'));
  assert.ok(consumer.indexOf('Download original context ZIP by producer ID') < consumer.indexOf('Validate actual GitHub ZIPs with strict extractor'));
}

test('actual ZIP handoff rejects lost upload identity, raw mode and extractor', () => {
  const { preflight } = splitWorkflow(workflow);
  assertRawZipHandoff(preflight);
  for (const fragment of [
    'lcov-artifact-id: ' + '$' + '{{ steps.lcov-upload.outputs.artifact-id }}',
    'context-archive-sha256: ' + '$' + '{{ steps.context-upload.outputs.artifact-digest }}',
    'skip-decompress: true',
    'test "$LCOV_ID" != "$CONTEXT_ID"',
    'test "${#lcov[@]}" -eq 1 && test "${#context[@]}" -eq 1 || exit 1',
    'test -f "${lcov[0]}" && test ! -L "${lcov[0]}" || exit 1',
    'test -f "${context[0]}" && test ! -L "${context[0]}" || exit 1',
    '/usr/bin/python3 -I -B "$GITHUB_WORKSPACE/scripts/ci/sonar_master_evidence_zip.py"',
  ]) assert.throws(() => assertRawZipHandoff(preflight.replace(fragment, '')));
});

test('raw ZIP digest bindings cannot be masked by decompressed handoff bindings', () => {
  const { preflight } = splitWorkflow(workflow);
  const marker = '\n      - name: Validate actual GitHub ZIPs with strict extractor\n';
  const [before, raw] = preflight.split(marker);
  assert.ok(raw);
  for (const binding of [
    'LCOV_ARCHIVE_SHA256:', 'CONTEXT_ARCHIVE_SHA256:', 'BACKEND_LCOV_SHA256:',
    'MOBILE_LCOV_SHA256:', 'EXPECTED_CONTEXT_SHA256:',
  ]) {
    assert.ok(raw.includes(binding));
    const mutated = before + marker + raw.replace(binding, 'REMOVED_BINDING:');
    assert.throws(() => assertRawZipHandoff(mutated), binding);
  }
});

function assertSameRunDownloadInputs(input) {
  assert.doesNotMatch(input, /^\s+(github-token|pattern):/m);
  assert.deepEqual(input.match(/^\s+run-id:.*$/gm), [
    '      run-id: ' + '
  const { preflight, scanner } = splitWorkflow(workflow);
  assert.equal(preflight.split(reportName).length - 1, 2);
  assert.equal(scanner.split(reportName).length - 1, 1);
  assert.equal((workflow.match(/digest-mismatch: error/g) || []).length, 6);
  assertSameRunDownloadInputs(workflow);
  assertRawZipHandoff(preflight);
  assertLcovHandoff(preflight);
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

test('all checkouts use validated route revisions with full history and no persisted credentials', () => {
  const ref = 'ref: ' + '$' + '{{ needs.candidate-routing.outputs.revision }}';
  assert.equal(workflow.split(ref).length - 1, 4);
  assert.equal(workflow.split('ref: ' + '$' + '{{ steps.candidate.outputs.revision }}').length - 1, 1);
  assert.equal((workflow.match(/fetch-depth: 0/g) || []).length, 5);
  assert.equal((workflow.match(/persist-credentials: false/g) || []).length, 5);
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


test('preparation is credential-free and scanner cannot install or compile dependencies', () => {
  const { preflight, scanner } = splitWorkflow(workflow);
  const preparation = preflight.split('\n  analysis-preparation:\n')[1];
  assert.ok(preparation.includes('pnpm install --frozen-lockfile --ignore-scripts'));
  assert.ok(preparation.includes('pnpm --filter @g88/shared exec tsc -b'));
  assert.ok(preparation.includes('Data-only TypeScript configuration parity: $count'));
  assert.doesNotMatch(scanner, /pnpm|setup-node|tsc -b|npm install|cache:/);
  assert.ok(scanner.includes('sonar_type_context.py restore < "$context"'));
});

test('scanner requires same-head data context, digest and strict archive restore', () => {
  const { preflight, scanner } = splitWorkflow(workflow);
  const contextName = '$' + '{{ needs.candidate-routing.outputs.context-name }}';
  assert.equal(preflight.split(contextName).length - 1, 2);
  assert.equal(scanner.split(contextName).length - 1, 1);
  assert.ok(scanner.includes('EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}'));
  assert.ok(scanner.includes('/usr/bin/sha256sum --check --strict'));
  assert.ok(scanner.indexOf('sha256sum --check --strict') < scanner.indexOf('sonar_type_context.py restore'));
  assert.ok(scanner.indexOf('sonar_type_context.py restore') < scanner.indexOf('id: sonar-auth'));
});

test('scanner refuses a pre-existing tool cache and pins the verified download', () => {
  const { scanner } = splitWorkflow(workflow);
  assert.ok(scanner.includes('test ! -e "$RUNNER_TOOL_CACHE/sonar-scanner-cli" && test ! -L "$RUNNER_TOOL_CACHE/sonar-scanner-cli"'));
  assert.ok(scanner.indexOf('Reject pre-existing scanner tool cache') < scanner.indexOf('id: sonar-auth'));
  assert.ok(scanner.includes("scannerVersion: '8.5.0.16571'"));
  assert.ok(scanner.includes('scannerBinariesUrl: https://binaries.sonarsource.com/Distribution/sonar-scanner-cli'));
  assert.ok(scanner.includes("skipSignatureVerification: 'false'"));
});

test('scanner fails closed on returned organization and project before scan', () => {
  const { scanner } = splitWorkflow(workflow);
  assert.ok(scanner.includes('RETURNED_ORGANIZATION: ' + '$' + '{{ steps.sonar-auth.outputs.organization }}'));
  assert.ok(scanner.includes('RETURNED_PROJECT: ' + '$' + '{{ steps.sonar-auth.outputs.project-key }}'));
  assert.ok(scanner.includes('test "$RETURNED_ORGANIZATION" = valentingancheva1'));
  assert.ok(scanner.includes('test "$RETURNED_PROJECT" = ValentinGanchevA1_general'));
  assert.ok(scanner.indexOf('id: sonar-auth') < scanner.indexOf('Verify returned Sonar project binding'));
  assert.ok(scanner.indexOf('Verify returned Sonar project binding') < scanner.indexOf('SonarSource/sonarqube-scan-action@'));
  assert.ok(scanner.includes('-Dsonar.organization=valentingancheva1'));
  assert.ok(scanner.includes('-Dsonar.projectKey=ValentinGanchevA1_general'));
});


function assertContextHandoff(preflight) {
  const [producers, consumer] = preflight.split('\n  evidence-verification:\n');
  assert.ok(consumer);
  assert.ok(producers.includes('BEFORE_ROOT="$GITHUB_WORKSPACE" AFTER_ROOT="$roundtrip"'));
  assert.ok(producers.includes('sonar_type_context.py compare'));
  assert.ok(producers.includes('3< "$RUNNER_TEMP/context-before.json" 4< "$RUNNER_TEMP/context-after.json"'));
  assert.ok(producers.includes('context-sha256: ' + '$' + '{{ steps.context-digest.outputs.sha256 }}'));
  assert.doesNotMatch(producers, /Download same-run data-only context/);
  assert.ok(consumer.includes('Download same-run data-only context for handoff test'));
  const verification = namedStep(consumer, 'Verify context artifact round-trip');
  assert.ok(verification.includes('EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}'));
  assert.ok(verification.includes('[[ "$EXPECTED_CONTEXT_SHA256" =~ ^[0-9a-f]{64}$ ]]'));
  assert.ok(verification.includes('test -f "$context" && test ! -L "$context" && test -s "$context"'));
  assert.ok(verification.includes('"$EXPECTED_CONTEXT_SHA256" "$context" | /usr/bin/sha256sum --check --strict'));
}

test('preparation retains config parity and verifies context after both producers complete', () => {
  const { preflight } = splitWorkflow(workflow);
  assertContextHandoff(preflight);
  for (const fragment of [
    'EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}',
    '"$EXPECTED_CONTEXT_SHA256" "$context" | /usr/bin/sha256sum --check --strict',
  ]) {
    assert.throws(() => assertContextHandoff(preflight.replace(fragment, '')));
  }
});


// CONFIG-10E: synthetic master continuity contract, not an active event route.
const masterSha = 'a'.repeat(40);
const previousSha = 'b'.repeat(40);
const expectedRepo = 'ValentinGanchevA1/general';
const expectedRepoId = 1238636759;

function masterFixture() {
  const context = {
    eventName: 'push', repository: expectedRepo, repositoryId: expectedRepoId,
    ref: 'refs/heads/master', sha: masterSha, runId: 123,
  };
  const event = {
    repository: { full_name: expectedRepo, id: expectedRepoId, default_branch: 'master' },
    ref: 'refs/heads/master', before: previousSha, after: masterSha,
    created: false, deleted: false, forced: false, head_commit: { id: masterSha },
  };
  return { context, event };
}

function evidenceFixture(candidate) {
  const workflowRun = {
    id: candidate.runId, repository_id: expectedRepoId, head_repository_id: expectedRepoId,
    head_branch: 'master', head_sha: candidate.revision,
  };
  const artifact = (id, name) => ({
    id, name, expired: false, digest: 'sha256:' + 'c'.repeat(64),
    workflow_run: { ...workflowRun },
  });
  return {
    checkoutSha: candidate.revision, currentMasterSha: candidate.revision,
    context: artifact(1, candidate.contextName), lcov: artifact(2, candidate.lcovName),
  };
}

test('master model plans only the exact pushed commit and SHA-bound artifact names', () => {
  const { context, event } = masterFixture();
  assert.deepEqual(masterCandidate(context, event), {
    revision: masterSha, runId: 123, branch: 'master',
    contextName: 'nexus-sonar-context-' + masterSha,
    lcovName: 'nexus-sonar-preflight-lcov-' + masterSha,
  });
});

test('master model rejects PR, dispatch, tag and non-master contexts', () => {
  const { context, event } = masterFixture();
  for (const change of [
    { eventName: 'pull_request' }, { eventName: 'pull_request_target' },
    { eventName: 'workflow_dispatch' }, { eventName: 'workflow_run' },
    { ref: 'refs/heads/ci/sonar-vii-analysis-preflight' }, { ref: 'refs/tags/v1' },
  ]) {
    assert.equal(masterCandidate({ ...context, ...change }, event), null);
  }
  assert.equal(masterCandidate(context, { ...event, ref: 'refs/heads/other' }), null);
});

test('master model rejects foreign repository identity and changed default branch', () => {
  const { context, event } = masterFixture();
  for (const change of [{ repository: 'other/general' }, { repositoryId: 42 }]) {
    assert.equal(masterCandidate({ ...context, ...change }, event), null);
  }
  for (const change of [{ full_name: 'other/general' }, { id: 42 }, { default_branch: 'main' }]) {
    assert.equal(masterCandidate(context, { ...event, repository: { ...event.repository, ...change } }), null);
  }
});

test('master model rejects deleted, created, forced and incomplete push events', () => {
  const { context, event } = masterFixture();
  for (const change of [
    { created: true }, { deleted: true }, { forced: true }, { forced: undefined },
    { head_commit: null }, { head_commit: { id: previousSha } },
    { before: '0'.repeat(40) }, { before: masterSha }, { after: previousSha },
  ]) {
    assert.equal(masterCandidate(context, { ...event, ...change }), null);
  }
  assert.equal(masterCandidate(context, null), null);
});

test('master model rejects malformed revisions and run IDs', () => {
  const { context, event } = masterFixture();
  for (const sha of ['0'.repeat(40), masterSha + '\n', 'A'.repeat(40), '../master', undefined]) {
    assert.equal(masterCandidate({ ...context, sha }, event), null);
  }
  for (const runId of [0, -1, 1.5, '123', undefined]) {
    assert.equal(masterCandidate({ ...context, runId }, event), null);
  }
});

test('master evidence matches both same-run artifacts and current tip', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  assert.ok(candidate);
  assert.equal(matchesMasterEvidence(candidate, evidenceFixture(candidate)), true);
});

test('master evidence rejects stale master, checkout mismatch and missing evidence', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  for (const change of [
    { checkoutSha: previousSha }, { currentMasterSha: previousSha },
    { currentMasterSha: undefined }, { context: null }, { lcov: null },
  ]) {
    assert.equal(matchesMasterEvidence(candidate, { ...evidence, ...change }), false);
  }
  assert.equal(matchesMasterEvidence(null, evidence), false);
  assert.equal(matchesMasterEvidence(candidate, null), false);
});

test('master evidence rejects cross-run, cross-repository, expired and misnamed artifacts', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  for (const key of ['context', 'lcov']) {
    const original = evidence[key];
    for (const change of [
      { id: 0 }, { expired: true }, { expired: undefined },
      { name: original.name + '-wrong' }, { digest: 'invalid' },
      { digest: original.digest + '\n' },
    ]) {
      assert.equal(matchesMasterEvidence(candidate, { ...evidence, [key]: { ...original, ...change } }), false);
    }
    for (const change of [
      { id: 999 }, { repository_id: 42 }, { head_repository_id: 42 },
      { head_branch: 'ci/sonar-vii-analysis-preflight' }, { head_sha: previousSha },
    ]) {
      const wrong = { ...original, workflow_run: { ...original.workflow_run, ...change } };
      assert.equal(matchesMasterEvidence(candidate, { ...evidence, [key]: wrong }), false);
    }
  }
  assert.equal(matchesMasterEvidence(candidate, {
    ...evidence, lcov: { ...evidence.lcov, id: evidence.context.id },
  }), false);
});

test('master continuity model cannot enable the existing workflow', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-continuity\.mjs/);
  const pushTrigger = '  push:\n    branches: [master]\n  pull_request:\n';
  const widened = workflow.replace('  pull_request:\n', pushTrigger);
  assert.throws(() => assertDormant(widened), /unexpected trigger section/);
});


// CONFIG-11B.1: executable evidence admission, still no active master event route.
const evidencePaths = {
  lcovArchive: 'lcov.zip',
  contextArchive: 'context.zip',
  backend: 'backend/coverage/lcov.sonar.info',
  mobile: 'mobile/coverage/lcov.sonar.info',
  context: 'nexus-sonar-context.tar.gz',
};

function admissionFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-admission-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { context, event } = masterFixture();
  const evidence = evidenceFixture(masterCandidate(context, event));
  const digests = {};
  for (const [key, relative] of Object.entries(evidencePaths)) {
    const filename = path.join(root, relative);
    const bytes = Buffer.from('synthetic-' + key);
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename, bytes);
    digests[key] = createHash('sha256').update(bytes).digest('hex');
  }
  evidence.lcov.digest = 'sha256:' + digests.lcovArchive;
  evidence.context.digest = 'sha256:' + digests.contextArchive;
  return { root, input: { context, event, evidence, producerDigests: {
    backend: digests.backend, mobile: digests.mobile, context: digests.context,
  } } };
}

test('master admission verifies all five artifact and inner file digests', async (t) => {
  const { root, input } = admissionFixture(t);
  assert.deepEqual(await masterEvidenceAdmission(input, root), {
    status: 'EVIDENCE_READY_FOR_REVIEW', revision: masterSha, runId: 123, verifiedFiles: 5,
  });
});

test('master admission rejects invalid event and stale tip before file verification', async (t) => {
  const { root, input } = admissionFixture(t);
  const event = { ...input.event, forced: true };
  assert.deepEqual(await masterEvidenceAdmission({ ...input, event }, root),
    { status: 'BLOCKED', reason: 'EVENT_IDENTITY' });
  const evidence = { ...input.evidence, currentMasterSha: previousSha };
  assert.deepEqual(await masterEvidenceAdmission({ ...input, evidence }, root),
    { status: 'BLOCKED', reason: 'REVISION_OR_ARTIFACT_IDENTITY' });
});

test('master admission rejects missing or malformed producer digests', async (t) => {
  const { root, input } = admissionFixture(t);
  for (const value of [undefined, '', 'f'.repeat(63), 'F'.repeat(64), '0'.repeat(64) + '\n']) {
    const producerDigests = { ...input.producerDigests, mobile: value };
    assert.deepEqual(await masterEvidenceAdmission({ ...input, producerDigests }, root),
      { status: 'BLOCKED', reason: 'INVALID_PRODUCER_DIGEST' });
  }
});

test('master admission rejects tampering of each archive or inner evidence file', async (t) => {
  for (const [key, relative] of Object.entries(evidencePaths)) {
    const { root, input } = admissionFixture(t);
    writeFileSync(path.join(root, relative), 'tampered-' + key);
    assert.deepEqual(await masterEvidenceAdmission(input, root),
      { status: 'BLOCKED', reason: 'CONTENT_DIGEST_MISMATCH' });
  }
});

test('master admission rejects missing, empty, directory and symlink evidence', async (t) => {
  for (const kind of ['missing', 'empty', 'directory', 'symlink']) {
    const { root, input } = admissionFixture(t);
    const filename = path.join(root, evidencePaths.backend);
    rmSync(filename);
    if (kind === 'empty') writeFileSync(filename, '');
    if (kind === 'directory') mkdirSync(filename);
    if (kind === 'symlink') symlinkSync(path.join(root, evidencePaths.mobile), filename);
    assert.deepEqual(await masterEvidenceAdmission(input, root),
      { status: 'BLOCKED', reason: 'EVIDENCE_UNAVAILABLE_OR_UNSAFE' });
  }
});

test('master admission cannot enable a scanner or bypass reviewed routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-admission\.mjs/);
});


// CONFIG-11B.2-B: authenticated metadata contract; synthetic HTTP transport only.
function metadataFixture() {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  const producer = {
    lcovId: evidence.lcov.id, contextId: evidence.context.id,
    lcovArchive: evidence.lcov.digest.slice(7), contextArchive: evidence.context.digest.slice(7),
    backend: 'd'.repeat(64), mobile: 'e'.repeat(64), context: 'f'.repeat(64),
  };
  return {
    input: { context: { ...context, runAttempt: 1 }, event, checkoutSha: candidate.revision, producer },
    run: { id: candidate.runId, run_attempt: 1, repository: { id: expectedRepoId },
      head_repository: { id: expectedRepoId }, event: 'push', head_branch: 'master',
      head_sha: candidate.revision, workflow_id: 443047749, path: '.github/workflows/sonarcloud.yml',
      status: 'in_progress' },
    list: { total_count: 2, artifacts: [evidence.lcov, evidence.context] },
    tip: { name: 'master', commit: { sha: candidate.revision } },
  };
}

function metadataTransport(fixture) {
  const requests = [];
  const root = 'https://api.github.com/repos/ValentinGanchevA1/general';
  const fetcher = async (url, options) => {
    requests.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token');
    assert.ok(options.signal instanceof AbortSignal);
    const routes = {
      [root + '/actions/runs/123']: fixture.run,
      [root + '/actions/runs/123/artifacts?per_page=100']: fixture.list,
      [root + '/branches/master']: fixture.tip,
    };
    assert.ok(Object.hasOwn(routes, url));
    return Response.json(routes[url]);
  };
  return { requests, fetcher };
}

test('master metadata binds fixed REST routes to run attempt and current producer IDs', async () => {
  const fixture = metadataFixture();
  const { requests, fetcher } = metadataTransport(fixture);
  const result = await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher);
  assert.equal(result.status, 'METADATA_READY_FOR_REVIEW');
  assert.equal(requests.length, 3);
  assert.deepEqual(result.producerDigests, { backend: 'd'.repeat(64), mobile: 'e'.repeat(64), context: 'f'.repeat(64) });
  assert.equal(result.evidence.currentMasterSha, masterSha);
});

test('master metadata rejects invalid inputs before any network request', async () => {
  const fixture = metadataFixture();
  for (const change of [
    { checkoutSha: previousSha },
    { context: { ...fixture.input.context, runAttempt: 0 } },
    { producer: { ...fixture.input.producer, lcovId: 0 } },
    { producer: { ...fixture.input.producer, contextArchive: 'bad' } },
  ]) {
    const { requests, fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata({ ...fixture.input, ...change }, 'synthetic-token', fetcher)).status, 'BLOCKED');
    assert.equal(requests.length, 0);
  }
  const { requests, fetcher } = metadataTransport(fixture);
  assert.equal((await acquireMasterMetadata(fixture.input, 'bad\nvalue', fetcher)).reason, 'INVALID_AUTH_INPUT');
  assert.equal(requests.length, 0);
});

test('master metadata rejects ASCII controls, whitespace and Unicode whitespace before fetch', async () => {
  const fixture = metadataFixture();
  const { fetcher, requests } = metadataTransport(fixture);
  const forbidden = [
    ...Array.from({ length: 33 }, (_, code) => String.fromCodePoint(code)),
    String.fromCodePoint(127),
    ...[0x00a0, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]
      .map(code => String.fromCodePoint(code)),
  ];
  for (const character of forbidden) {
    const result = await acquireMasterMetadata(fixture.input, 'synthetic' + character + 'token', fetcher);
    assert.equal(result.reason, 'INVALID_AUTH_INPUT', 'code point ' + character.codePointAt(0));
  }
  assert.equal(requests.length, 0);
});

test('master metadata rejects different run, attempt, workflow, event and revision', async () => {
  for (const change of [
    { id: 124 }, { run_attempt: 2 }, { event: 'pull_request' }, { head_branch: 'other' },
    { head_sha: previousSha }, { workflow_id: 99 }, { path: '.github/workflows/other.yml' },
    { head_repository: { id: 99 } }, { status: 'completed' },
  ]) {
    const fixture = metadataFixture();
    Object.assign(fixture.run, change);
    const { requests, fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'RUN_IDENTITY');
    assert.equal(requests.length, 1);
  }
});

test('master metadata rejects wrong upload IDs, digests and duplicate or paginated evidence', async () => {
  for (const change of [
    list => { list.artifacts[0].id = 999; },
    list => { list.artifacts[0].digest = 'sha256:' + '0'.repeat(64); },
    list => { list.artifacts[1] = list.artifacts[0]; },
    list => { list.total_count = 3; },
  ]) {
    const fixture = metadataFixture();
    change(fixture.list);
    const { fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'ARTIFACT_OUTPUT_MISMATCH');
  }
});

test('master metadata rejects stale remote tip, expired artifact and cross-run metadata', async () => {
  for (const change of [
    fixture => { fixture.tip.commit.sha = previousSha; },
    fixture => { fixture.list.artifacts[0].expired = true; },
    fixture => { fixture.list.artifacts[0].workflow_run.id = 124; },
    fixture => { fixture.list.artifacts[0].name = 'incorrect'; },
  ]) {
    const fixture = metadataFixture();
    change(fixture);
    const { fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  }
});

test('master metadata fails closed on HTTP errors, malformed and oversized JSON', async () => {
  const fixture = metadataFixture();
  for (const response of [
    new Response('forbidden', { status: 403 }),
    new Response('invalid json'),
    new Response('x'.repeat(1024 * 1024 + 1)),
  ]) {
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', async () => response)).reason, 'METADATA_UNAVAILABLE');
  }
  assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', async () => { throw new Error('transport failed'); })).reason, 'METADATA_UNAVAILABLE');
});

test('master metadata remains outside active workflow routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-metadata\.mjs/);
});


// CONFIG-11B.2-C: actual Python ZIP extraction, synthetic GitHub transport.
function integrationFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-integration-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const python = [
    'import zipfile',
    'with zipfile.ZipFile("lcov.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:',
    '    z.writestr("backend/coverage/lcov.sonar.info", b"backend-fixture")',
    '    z.writestr("mobile/coverage/lcov.sonar.info", b"mobile-fixture")',
    'with zipfile.ZipFile("context.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:',
    '    z.writestr("nexus-sonar-context.tar.gz", b"context-fixture")',
  ].join('\n');
  const result = spawnSync('/usr/bin/python3', ['-I', '-B', '-c', python], {
    cwd: root, env: {}, encoding: 'utf8', timeout: 10000, maxBuffer: 8192,
  });
  assert.equal(result.status, 0, 'synthetic ZIP creation failed');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const fixture = metadataFixture();
  const producer = fixture.input.producer;
  producer.lcovArchive = hash(readFileSync(path.join(root, 'lcov.zip')));
  producer.contextArchive = hash(readFileSync(path.join(root, 'context.zip')));
  producer.backend = hash('backend-fixture');
  producer.mobile = hash('mobile-fixture');
  producer.context = hash('context-fixture');
  fixture.list.artifacts.find(x => x.id === producer.lcovId).digest = 'sha256:' + producer.lcovArchive;
  fixture.list.artifacts.find(x => x.id === producer.contextId).digest = 'sha256:' + producer.contextArchive;
  return { root, fixture };
}

function stagedDirectories(root) {
  return readdirSync(root).filter(name => name.startsWith('master-evidence-'));
}

test('master integration verifies real ZIP extraction and five file digests with two metadata reads', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
  assert.equal(result.status, 'EVIDENCE_READY_FOR_REVIEW');
  assert.equal(result.verifiedFiles, 5);
  assert.equal(result.revision, masterSha);
  assert.equal(requests.length, 6);
  assert.deepEqual(stagedDirectories(root), [path.basename(result.directory)]);
  assert.equal(readFileSync(path.join(result.directory, evidencePaths.backend), 'utf8'), 'backend-fixture');
});

test('master integration rejects stale initial metadata without extracting archives', async (t) => {
  const { root, fixture } = integrationFixture(t);
  fixture.tip.commit.sha = previousSha;
  const { fetcher } = metadataTransport(fixture);
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
  assert.equal(result.reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration rejects altered ZIP and mismatching producer inner digest', async (t) => {
  for (const kind of ['archive', 'inner']) {
    const { root, fixture } = integrationFixture(t);
    if (kind === 'archive') writeFileSync(path.join(root, 'lcov.zip'), 'tampered');
    else fixture.input.producer.mobile = '0'.repeat(64);
    const { fetcher, requests } = metadataTransport(fixture);
    const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
    assert.equal(result.reason, 'ZIP_VERIFICATION_FAILED');
    assert.equal(requests.length, 3);
    assert.deepEqual(stagedDirectories(root), []);
  }
});

test('master integration rechecks metadata after extraction and removes stale evidence', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const transport = (url, options) => {
    if (requests.length === 5) fixture.tip.commit.sha = previousSha;
    return fetcher(url, options);
  };
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, transport);
  assert.equal(result.reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  assert.equal(requests.length, 6);
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration detects staged content changes before final admission', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const transport = (url, options) => {
    if (requests.length === 3) {
      const [directory] = stagedDirectories(root);
      writeFileSync(path.join(root, directory, evidencePaths.mobile), 'tampered after extraction');
    }
    return fetcher(url, options);
  };
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, transport);
  assert.equal(result.reason, 'CONTENT_DIGEST_MISMATCH');
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration remains outside active workflow routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-evidence\.mjs/);
});


// CONFIG-11B.3-A: runner-format master route entrypoint, no active push trigger.
function routeEnvironment() {
  return {
    GITHUB_EVENT_NAME: 'push', GITHUB_REPOSITORY: expectedRepo,
    GITHUB_REPOSITORY_ID: String(expectedRepoId), GITHUB_REF: 'refs/heads/master',
    GITHUB_SHA: masterSha, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1',
  };
}

test('master route binds runner environment and exact event revision', () => {
  const { event } = masterFixture();
  const route = resolveMasterRoute(routeEnvironment(), event);
  assert.deepEqual(route, {
    revision: masterSha, runId: 123, runAttempt: 1, branch: 'master',
    contextName: 'nexus-sonar-context-' + masterSha,
    lcovName: 'nexus-sonar-preflight-lcov-' + masterSha,
  });
});

test('master route rejects foreign, stale, malformed and non-push runner environments', () => {
  const { event } = masterFixture();
  const env = routeEnvironment();
  for (const change of [
    { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/tags/master' },
    { GITHUB_REPOSITORY: 'foreign/general' }, { GITHUB_REPOSITORY_ID: '42' },
    { GITHUB_SHA: previousSha }, { GITHUB_SHA: masterSha + '\n' },
    { GITHUB_RUN_ID: '1e3' }, { GITHUB_RUN_ID: '9007199254740992' },
    { GITHUB_RUN_ATTEMPT: '0' }, { GITHUB_RUN_ATTEMPT: '01' },
    { GITHUB_RUN_ATTEMPT: undefined },
  ]) assert.equal(resolveMasterRoute({ ...env, ...change }, event), null);
  for (const change of [
    { forced: true }, { created: true }, { deleted: true },
    { after: previousSha }, { head_commit: { id: previousSha } },
  ]) assert.equal(resolveMasterRoute(env, { ...event, ...change }), null);
});

function routeCliFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-route-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const eventPath = path.join(root, 'event.json');
  writeFileSync(eventPath, JSON.stringify(masterFixture().event));
  const script = fileURLToPath(new URL('./sonar-master-route.mjs', import.meta.url));
  const run = (change = {}, args = []) => spawnSync(process.execPath, [script, ...args], {
    cwd: root, env: { ...routeEnvironment(), GITHUB_EVENT_PATH: eventPath, ...change },
    encoding: 'utf8', timeout: 10000, maxBuffer: 8192,
  });
  return { root, eventPath, run };
}

test('master route CLI emits only validated fixed GitHub output bindings', (t) => {
  const { run } = routeCliFixture(t);
  const result = run();
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, [
    'revision=' + masterSha, 'run-id=123', 'run-attempt=1',
    'context-name=nexus-sonar-context-' + masterSha,
    'lcov-name=nexus-sonar-preflight-lcov-' + masterSha,
    '',
  ].join('\n'));
});

test('master route CLI fails closed without outputs for invalid runner input or event file', (t) => {
  const { root, eventPath, run } = routeCliFixture(t);
  const assertBlocked = result => {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'MASTER_ROUTE_BLOCKED\n');
  };
  assertBlocked(run({ GITHUB_EVENT_NAME: 'pull_request' }));
  assertBlocked(run({ GITHUB_EVENT_PATH: 'event.json' }));
  assertBlocked(run({}, ['unexpected']));
  const link = path.join(root, 'link.json');
  symlinkSync(eventPath, link);
  assertBlocked(run({ GITHUB_EVENT_PATH: link }));
  writeFileSync(eventPath, 'invalid JSON');
  assertBlocked(run());
  writeFileSync(eventPath, Buffer.alloc(25 * 1024 * 1024 + 1));
  assertBlocked(run());
  rmSync(eventPath);
  assertBlocked(run());
});

test('master route CLI is invoked exactly once by the reviewed routing job', () => {
  assertDormant(workflow);
  assert.equal((workflow.match(/sonar-master-route\.mjs/g) || []).length, 1);
});
 + '{{ steps.route.outputs.run-id }}',
  ]);
}

test('same-run download guard permits only the reviewed routing run-id output', () => {
  assertSameRunDownloadInputs(workflow);
  const marker = '          digest-mismatch: error';
  assert.ok(workflow.includes(marker));
  for (const key of ['run-id', 'github-token', 'pattern']) {
    assert.throws(() => assertSameRunDownloadInputs(workflow.replace(marker, marker + '\n          ' + key + ': unexpected')));
  }
  assert.throws(() => assertSameRunDownloadInputs(workflow.replace('      run-id: ' + '
  const { preflight, scanner } = splitWorkflow(workflow);
  assert.equal(preflight.split(reportName).length - 1, 2);
  assert.equal(scanner.split(reportName).length - 1, 1);
  assert.equal((workflow.match(/digest-mismatch: error/g) || []).length, 6);
  assertSameRunDownloadInputs(workflow);
  assertRawZipHandoff(preflight);
  assertLcovHandoff(preflight);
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

test('all checkouts use validated route revisions with full history and no persisted credentials', () => {
  const ref = 'ref: ' + '$' + '{{ needs.candidate-routing.outputs.revision }}';
  assert.equal(workflow.split(ref).length - 1, 4);
  assert.equal(workflow.split('ref: ' + '$' + '{{ steps.candidate.outputs.revision }}').length - 1, 1);
  assert.equal((workflow.match(/fetch-depth: 0/g) || []).length, 5);
  assert.equal((workflow.match(/persist-credentials: false/g) || []).length, 5);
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


test('preparation is credential-free and scanner cannot install or compile dependencies', () => {
  const { preflight, scanner } = splitWorkflow(workflow);
  const preparation = preflight.split('\n  analysis-preparation:\n')[1];
  assert.ok(preparation.includes('pnpm install --frozen-lockfile --ignore-scripts'));
  assert.ok(preparation.includes('pnpm --filter @g88/shared exec tsc -b'));
  assert.ok(preparation.includes('Data-only TypeScript configuration parity: $count'));
  assert.doesNotMatch(scanner, /pnpm|setup-node|tsc -b|npm install|cache:/);
  assert.ok(scanner.includes('sonar_type_context.py restore < "$context"'));
});

test('scanner requires same-head data context, digest and strict archive restore', () => {
  const { preflight, scanner } = splitWorkflow(workflow);
  const contextName = '$' + '{{ needs.candidate-routing.outputs.context-name }}';
  assert.equal(preflight.split(contextName).length - 1, 2);
  assert.equal(scanner.split(contextName).length - 1, 1);
  assert.ok(scanner.includes('EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}'));
  assert.ok(scanner.includes('/usr/bin/sha256sum --check --strict'));
  assert.ok(scanner.indexOf('sha256sum --check --strict') < scanner.indexOf('sonar_type_context.py restore'));
  assert.ok(scanner.indexOf('sonar_type_context.py restore') < scanner.indexOf('id: sonar-auth'));
});

test('scanner refuses a pre-existing tool cache and pins the verified download', () => {
  const { scanner } = splitWorkflow(workflow);
  assert.ok(scanner.includes('test ! -e "$RUNNER_TOOL_CACHE/sonar-scanner-cli" && test ! -L "$RUNNER_TOOL_CACHE/sonar-scanner-cli"'));
  assert.ok(scanner.indexOf('Reject pre-existing scanner tool cache') < scanner.indexOf('id: sonar-auth'));
  assert.ok(scanner.includes("scannerVersion: '8.5.0.16571'"));
  assert.ok(scanner.includes('scannerBinariesUrl: https://binaries.sonarsource.com/Distribution/sonar-scanner-cli'));
  assert.ok(scanner.includes("skipSignatureVerification: 'false'"));
});

test('scanner fails closed on returned organization and project before scan', () => {
  const { scanner } = splitWorkflow(workflow);
  assert.ok(scanner.includes('RETURNED_ORGANIZATION: ' + '$' + '{{ steps.sonar-auth.outputs.organization }}'));
  assert.ok(scanner.includes('RETURNED_PROJECT: ' + '$' + '{{ steps.sonar-auth.outputs.project-key }}'));
  assert.ok(scanner.includes('test "$RETURNED_ORGANIZATION" = valentingancheva1'));
  assert.ok(scanner.includes('test "$RETURNED_PROJECT" = ValentinGanchevA1_general'));
  assert.ok(scanner.indexOf('id: sonar-auth') < scanner.indexOf('Verify returned Sonar project binding'));
  assert.ok(scanner.indexOf('Verify returned Sonar project binding') < scanner.indexOf('SonarSource/sonarqube-scan-action@'));
  assert.ok(scanner.includes('-Dsonar.organization=valentingancheva1'));
  assert.ok(scanner.includes('-Dsonar.projectKey=ValentinGanchevA1_general'));
});


function assertContextHandoff(preflight) {
  const [producers, consumer] = preflight.split('\n  evidence-verification:\n');
  assert.ok(consumer);
  assert.ok(producers.includes('BEFORE_ROOT="$GITHUB_WORKSPACE" AFTER_ROOT="$roundtrip"'));
  assert.ok(producers.includes('sonar_type_context.py compare'));
  assert.ok(producers.includes('3< "$RUNNER_TEMP/context-before.json" 4< "$RUNNER_TEMP/context-after.json"'));
  assert.ok(producers.includes('context-sha256: ' + '$' + '{{ steps.context-digest.outputs.sha256 }}'));
  assert.doesNotMatch(producers, /Download same-run data-only context/);
  assert.ok(consumer.includes('Download same-run data-only context for handoff test'));
  const verification = namedStep(consumer, 'Verify context artifact round-trip');
  assert.ok(verification.includes('EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}'));
  assert.ok(verification.includes('[[ "$EXPECTED_CONTEXT_SHA256" =~ ^[0-9a-f]{64}$ ]]'));
  assert.ok(verification.includes('test -f "$context" && test ! -L "$context" && test -s "$context"'));
  assert.ok(verification.includes('"$EXPECTED_CONTEXT_SHA256" "$context" | /usr/bin/sha256sum --check --strict'));
}

test('preparation retains config parity and verifies context after both producers complete', () => {
  const { preflight } = splitWorkflow(workflow);
  assertContextHandoff(preflight);
  for (const fragment of [
    'EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}',
    '"$EXPECTED_CONTEXT_SHA256" "$context" | /usr/bin/sha256sum --check --strict',
  ]) {
    assert.throws(() => assertContextHandoff(preflight.replace(fragment, '')));
  }
});


// CONFIG-10E: synthetic master continuity contract, not an active event route.
const masterSha = 'a'.repeat(40);
const previousSha = 'b'.repeat(40);
const expectedRepo = 'ValentinGanchevA1/general';
const expectedRepoId = 1238636759;

function masterFixture() {
  const context = {
    eventName: 'push', repository: expectedRepo, repositoryId: expectedRepoId,
    ref: 'refs/heads/master', sha: masterSha, runId: 123,
  };
  const event = {
    repository: { full_name: expectedRepo, id: expectedRepoId, default_branch: 'master' },
    ref: 'refs/heads/master', before: previousSha, after: masterSha,
    created: false, deleted: false, forced: false, head_commit: { id: masterSha },
  };
  return { context, event };
}

function evidenceFixture(candidate) {
  const workflowRun = {
    id: candidate.runId, repository_id: expectedRepoId, head_repository_id: expectedRepoId,
    head_branch: 'master', head_sha: candidate.revision,
  };
  const artifact = (id, name) => ({
    id, name, expired: false, digest: 'sha256:' + 'c'.repeat(64),
    workflow_run: { ...workflowRun },
  });
  return {
    checkoutSha: candidate.revision, currentMasterSha: candidate.revision,
    context: artifact(1, candidate.contextName), lcov: artifact(2, candidate.lcovName),
  };
}

test('master model plans only the exact pushed commit and SHA-bound artifact names', () => {
  const { context, event } = masterFixture();
  assert.deepEqual(masterCandidate(context, event), {
    revision: masterSha, runId: 123, branch: 'master',
    contextName: 'nexus-sonar-context-' + masterSha,
    lcovName: 'nexus-sonar-preflight-lcov-' + masterSha,
  });
});

test('master model rejects PR, dispatch, tag and non-master contexts', () => {
  const { context, event } = masterFixture();
  for (const change of [
    { eventName: 'pull_request' }, { eventName: 'pull_request_target' },
    { eventName: 'workflow_dispatch' }, { eventName: 'workflow_run' },
    { ref: 'refs/heads/ci/sonar-vii-analysis-preflight' }, { ref: 'refs/tags/v1' },
  ]) {
    assert.equal(masterCandidate({ ...context, ...change }, event), null);
  }
  assert.equal(masterCandidate(context, { ...event, ref: 'refs/heads/other' }), null);
});

test('master model rejects foreign repository identity and changed default branch', () => {
  const { context, event } = masterFixture();
  for (const change of [{ repository: 'other/general' }, { repositoryId: 42 }]) {
    assert.equal(masterCandidate({ ...context, ...change }, event), null);
  }
  for (const change of [{ full_name: 'other/general' }, { id: 42 }, { default_branch: 'main' }]) {
    assert.equal(masterCandidate(context, { ...event, repository: { ...event.repository, ...change } }), null);
  }
});

test('master model rejects deleted, created, forced and incomplete push events', () => {
  const { context, event } = masterFixture();
  for (const change of [
    { created: true }, { deleted: true }, { forced: true }, { forced: undefined },
    { head_commit: null }, { head_commit: { id: previousSha } },
    { before: '0'.repeat(40) }, { before: masterSha }, { after: previousSha },
  ]) {
    assert.equal(masterCandidate(context, { ...event, ...change }), null);
  }
  assert.equal(masterCandidate(context, null), null);
});

test('master model rejects malformed revisions and run IDs', () => {
  const { context, event } = masterFixture();
  for (const sha of ['0'.repeat(40), masterSha + '\n', 'A'.repeat(40), '../master', undefined]) {
    assert.equal(masterCandidate({ ...context, sha }, event), null);
  }
  for (const runId of [0, -1, 1.5, '123', undefined]) {
    assert.equal(masterCandidate({ ...context, runId }, event), null);
  }
});

test('master evidence matches both same-run artifacts and current tip', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  assert.ok(candidate);
  assert.equal(matchesMasterEvidence(candidate, evidenceFixture(candidate)), true);
});

test('master evidence rejects stale master, checkout mismatch and missing evidence', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  for (const change of [
    { checkoutSha: previousSha }, { currentMasterSha: previousSha },
    { currentMasterSha: undefined }, { context: null }, { lcov: null },
  ]) {
    assert.equal(matchesMasterEvidence(candidate, { ...evidence, ...change }), false);
  }
  assert.equal(matchesMasterEvidence(null, evidence), false);
  assert.equal(matchesMasterEvidence(candidate, null), false);
});

test('master evidence rejects cross-run, cross-repository, expired and misnamed artifacts', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  for (const key of ['context', 'lcov']) {
    const original = evidence[key];
    for (const change of [
      { id: 0 }, { expired: true }, { expired: undefined },
      { name: original.name + '-wrong' }, { digest: 'invalid' },
      { digest: original.digest + '\n' },
    ]) {
      assert.equal(matchesMasterEvidence(candidate, { ...evidence, [key]: { ...original, ...change } }), false);
    }
    for (const change of [
      { id: 999 }, { repository_id: 42 }, { head_repository_id: 42 },
      { head_branch: 'ci/sonar-vii-analysis-preflight' }, { head_sha: previousSha },
    ]) {
      const wrong = { ...original, workflow_run: { ...original.workflow_run, ...change } };
      assert.equal(matchesMasterEvidence(candidate, { ...evidence, [key]: wrong }), false);
    }
  }
  assert.equal(matchesMasterEvidence(candidate, {
    ...evidence, lcov: { ...evidence.lcov, id: evidence.context.id },
  }), false);
});

test('master continuity model cannot enable the existing workflow', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-continuity\.mjs/);
  const pushTrigger = '  push:\n    branches: [master]\n  pull_request:\n';
  const widened = workflow.replace('  pull_request:\n', pushTrigger);
  assert.throws(() => assertDormant(widened), /unexpected trigger section/);
});


// CONFIG-11B.1: executable evidence admission, still no active master event route.
const evidencePaths = {
  lcovArchive: 'lcov.zip',
  contextArchive: 'context.zip',
  backend: 'backend/coverage/lcov.sonar.info',
  mobile: 'mobile/coverage/lcov.sonar.info',
  context: 'nexus-sonar-context.tar.gz',
};

function admissionFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-admission-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { context, event } = masterFixture();
  const evidence = evidenceFixture(masterCandidate(context, event));
  const digests = {};
  for (const [key, relative] of Object.entries(evidencePaths)) {
    const filename = path.join(root, relative);
    const bytes = Buffer.from('synthetic-' + key);
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename, bytes);
    digests[key] = createHash('sha256').update(bytes).digest('hex');
  }
  evidence.lcov.digest = 'sha256:' + digests.lcovArchive;
  evidence.context.digest = 'sha256:' + digests.contextArchive;
  return { root, input: { context, event, evidence, producerDigests: {
    backend: digests.backend, mobile: digests.mobile, context: digests.context,
  } } };
}

test('master admission verifies all five artifact and inner file digests', async (t) => {
  const { root, input } = admissionFixture(t);
  assert.deepEqual(await masterEvidenceAdmission(input, root), {
    status: 'EVIDENCE_READY_FOR_REVIEW', revision: masterSha, runId: 123, verifiedFiles: 5,
  });
});

test('master admission rejects invalid event and stale tip before file verification', async (t) => {
  const { root, input } = admissionFixture(t);
  const event = { ...input.event, forced: true };
  assert.deepEqual(await masterEvidenceAdmission({ ...input, event }, root),
    { status: 'BLOCKED', reason: 'EVENT_IDENTITY' });
  const evidence = { ...input.evidence, currentMasterSha: previousSha };
  assert.deepEqual(await masterEvidenceAdmission({ ...input, evidence }, root),
    { status: 'BLOCKED', reason: 'REVISION_OR_ARTIFACT_IDENTITY' });
});

test('master admission rejects missing or malformed producer digests', async (t) => {
  const { root, input } = admissionFixture(t);
  for (const value of [undefined, '', 'f'.repeat(63), 'F'.repeat(64), '0'.repeat(64) + '\n']) {
    const producerDigests = { ...input.producerDigests, mobile: value };
    assert.deepEqual(await masterEvidenceAdmission({ ...input, producerDigests }, root),
      { status: 'BLOCKED', reason: 'INVALID_PRODUCER_DIGEST' });
  }
});

test('master admission rejects tampering of each archive or inner evidence file', async (t) => {
  for (const [key, relative] of Object.entries(evidencePaths)) {
    const { root, input } = admissionFixture(t);
    writeFileSync(path.join(root, relative), 'tampered-' + key);
    assert.deepEqual(await masterEvidenceAdmission(input, root),
      { status: 'BLOCKED', reason: 'CONTENT_DIGEST_MISMATCH' });
  }
});

test('master admission rejects missing, empty, directory and symlink evidence', async (t) => {
  for (const kind of ['missing', 'empty', 'directory', 'symlink']) {
    const { root, input } = admissionFixture(t);
    const filename = path.join(root, evidencePaths.backend);
    rmSync(filename);
    if (kind === 'empty') writeFileSync(filename, '');
    if (kind === 'directory') mkdirSync(filename);
    if (kind === 'symlink') symlinkSync(path.join(root, evidencePaths.mobile), filename);
    assert.deepEqual(await masterEvidenceAdmission(input, root),
      { status: 'BLOCKED', reason: 'EVIDENCE_UNAVAILABLE_OR_UNSAFE' });
  }
});

test('master admission cannot enable a scanner or bypass reviewed routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-admission\.mjs/);
});


// CONFIG-11B.2-B: authenticated metadata contract; synthetic HTTP transport only.
function metadataFixture() {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  const producer = {
    lcovId: evidence.lcov.id, contextId: evidence.context.id,
    lcovArchive: evidence.lcov.digest.slice(7), contextArchive: evidence.context.digest.slice(7),
    backend: 'd'.repeat(64), mobile: 'e'.repeat(64), context: 'f'.repeat(64),
  };
  return {
    input: { context: { ...context, runAttempt: 1 }, event, checkoutSha: candidate.revision, producer },
    run: { id: candidate.runId, run_attempt: 1, repository: { id: expectedRepoId },
      head_repository: { id: expectedRepoId }, event: 'push', head_branch: 'master',
      head_sha: candidate.revision, workflow_id: 443047749, path: '.github/workflows/sonarcloud.yml',
      status: 'in_progress' },
    list: { total_count: 2, artifacts: [evidence.lcov, evidence.context] },
    tip: { name: 'master', commit: { sha: candidate.revision } },
  };
}

function metadataTransport(fixture) {
  const requests = [];
  const root = 'https://api.github.com/repos/ValentinGanchevA1/general';
  const fetcher = async (url, options) => {
    requests.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token');
    assert.ok(options.signal instanceof AbortSignal);
    const routes = {
      [root + '/actions/runs/123']: fixture.run,
      [root + '/actions/runs/123/artifacts?per_page=100']: fixture.list,
      [root + '/branches/master']: fixture.tip,
    };
    assert.ok(Object.hasOwn(routes, url));
    return Response.json(routes[url]);
  };
  return { requests, fetcher };
}

test('master metadata binds fixed REST routes to run attempt and current producer IDs', async () => {
  const fixture = metadataFixture();
  const { requests, fetcher } = metadataTransport(fixture);
  const result = await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher);
  assert.equal(result.status, 'METADATA_READY_FOR_REVIEW');
  assert.equal(requests.length, 3);
  assert.deepEqual(result.producerDigests, { backend: 'd'.repeat(64), mobile: 'e'.repeat(64), context: 'f'.repeat(64) });
  assert.equal(result.evidence.currentMasterSha, masterSha);
});

test('master metadata rejects invalid inputs before any network request', async () => {
  const fixture = metadataFixture();
  for (const change of [
    { checkoutSha: previousSha },
    { context: { ...fixture.input.context, runAttempt: 0 } },
    { producer: { ...fixture.input.producer, lcovId: 0 } },
    { producer: { ...fixture.input.producer, contextArchive: 'bad' } },
  ]) {
    const { requests, fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata({ ...fixture.input, ...change }, 'synthetic-token', fetcher)).status, 'BLOCKED');
    assert.equal(requests.length, 0);
  }
  const { requests, fetcher } = metadataTransport(fixture);
  assert.equal((await acquireMasterMetadata(fixture.input, 'bad\nvalue', fetcher)).reason, 'INVALID_AUTH_INPUT');
  assert.equal(requests.length, 0);
});

test('master metadata rejects ASCII controls, whitespace and Unicode whitespace before fetch', async () => {
  const fixture = metadataFixture();
  const { fetcher, requests } = metadataTransport(fixture);
  const forbidden = [
    ...Array.from({ length: 33 }, (_, code) => String.fromCodePoint(code)),
    String.fromCodePoint(127),
    ...[0x00a0, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]
      .map(code => String.fromCodePoint(code)),
  ];
  for (const character of forbidden) {
    const result = await acquireMasterMetadata(fixture.input, 'synthetic' + character + 'token', fetcher);
    assert.equal(result.reason, 'INVALID_AUTH_INPUT', 'code point ' + character.codePointAt(0));
  }
  assert.equal(requests.length, 0);
});

test('master metadata rejects different run, attempt, workflow, event and revision', async () => {
  for (const change of [
    { id: 124 }, { run_attempt: 2 }, { event: 'pull_request' }, { head_branch: 'other' },
    { head_sha: previousSha }, { workflow_id: 99 }, { path: '.github/workflows/other.yml' },
    { head_repository: { id: 99 } }, { status: 'completed' },
  ]) {
    const fixture = metadataFixture();
    Object.assign(fixture.run, change);
    const { requests, fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'RUN_IDENTITY');
    assert.equal(requests.length, 1);
  }
});

test('master metadata rejects wrong upload IDs, digests and duplicate or paginated evidence', async () => {
  for (const change of [
    list => { list.artifacts[0].id = 999; },
    list => { list.artifacts[0].digest = 'sha256:' + '0'.repeat(64); },
    list => { list.artifacts[1] = list.artifacts[0]; },
    list => { list.total_count = 3; },
  ]) {
    const fixture = metadataFixture();
    change(fixture.list);
    const { fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'ARTIFACT_OUTPUT_MISMATCH');
  }
});

test('master metadata rejects stale remote tip, expired artifact and cross-run metadata', async () => {
  for (const change of [
    fixture => { fixture.tip.commit.sha = previousSha; },
    fixture => { fixture.list.artifacts[0].expired = true; },
    fixture => { fixture.list.artifacts[0].workflow_run.id = 124; },
    fixture => { fixture.list.artifacts[0].name = 'incorrect'; },
  ]) {
    const fixture = metadataFixture();
    change(fixture);
    const { fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  }
});

test('master metadata fails closed on HTTP errors, malformed and oversized JSON', async () => {
  const fixture = metadataFixture();
  for (const response of [
    new Response('forbidden', { status: 403 }),
    new Response('invalid json'),
    new Response('x'.repeat(1024 * 1024 + 1)),
  ]) {
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', async () => response)).reason, 'METADATA_UNAVAILABLE');
  }
  assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', async () => { throw new Error('transport failed'); })).reason, 'METADATA_UNAVAILABLE');
});

test('master metadata remains outside active workflow routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-metadata\.mjs/);
});


// CONFIG-11B.2-C: actual Python ZIP extraction, synthetic GitHub transport.
function integrationFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-integration-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const python = [
    'import zipfile',
    'with zipfile.ZipFile("lcov.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:',
    '    z.writestr("backend/coverage/lcov.sonar.info", b"backend-fixture")',
    '    z.writestr("mobile/coverage/lcov.sonar.info", b"mobile-fixture")',
    'with zipfile.ZipFile("context.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:',
    '    z.writestr("nexus-sonar-context.tar.gz", b"context-fixture")',
  ].join('\n');
  const result = spawnSync('/usr/bin/python3', ['-I', '-B', '-c', python], {
    cwd: root, env: {}, encoding: 'utf8', timeout: 10000, maxBuffer: 8192,
  });
  assert.equal(result.status, 0, 'synthetic ZIP creation failed');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const fixture = metadataFixture();
  const producer = fixture.input.producer;
  producer.lcovArchive = hash(readFileSync(path.join(root, 'lcov.zip')));
  producer.contextArchive = hash(readFileSync(path.join(root, 'context.zip')));
  producer.backend = hash('backend-fixture');
  producer.mobile = hash('mobile-fixture');
  producer.context = hash('context-fixture');
  fixture.list.artifacts.find(x => x.id === producer.lcovId).digest = 'sha256:' + producer.lcovArchive;
  fixture.list.artifacts.find(x => x.id === producer.contextId).digest = 'sha256:' + producer.contextArchive;
  return { root, fixture };
}

function stagedDirectories(root) {
  return readdirSync(root).filter(name => name.startsWith('master-evidence-'));
}

test('master integration verifies real ZIP extraction and five file digests with two metadata reads', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
  assert.equal(result.status, 'EVIDENCE_READY_FOR_REVIEW');
  assert.equal(result.verifiedFiles, 5);
  assert.equal(result.revision, masterSha);
  assert.equal(requests.length, 6);
  assert.deepEqual(stagedDirectories(root), [path.basename(result.directory)]);
  assert.equal(readFileSync(path.join(result.directory, evidencePaths.backend), 'utf8'), 'backend-fixture');
});

test('master integration rejects stale initial metadata without extracting archives', async (t) => {
  const { root, fixture } = integrationFixture(t);
  fixture.tip.commit.sha = previousSha;
  const { fetcher } = metadataTransport(fixture);
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
  assert.equal(result.reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration rejects altered ZIP and mismatching producer inner digest', async (t) => {
  for (const kind of ['archive', 'inner']) {
    const { root, fixture } = integrationFixture(t);
    if (kind === 'archive') writeFileSync(path.join(root, 'lcov.zip'), 'tampered');
    else fixture.input.producer.mobile = '0'.repeat(64);
    const { fetcher, requests } = metadataTransport(fixture);
    const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
    assert.equal(result.reason, 'ZIP_VERIFICATION_FAILED');
    assert.equal(requests.length, 3);
    assert.deepEqual(stagedDirectories(root), []);
  }
});

test('master integration rechecks metadata after extraction and removes stale evidence', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const transport = (url, options) => {
    if (requests.length === 5) fixture.tip.commit.sha = previousSha;
    return fetcher(url, options);
  };
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, transport);
  assert.equal(result.reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  assert.equal(requests.length, 6);
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration detects staged content changes before final admission', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const transport = (url, options) => {
    if (requests.length === 3) {
      const [directory] = stagedDirectories(root);
      writeFileSync(path.join(root, directory, evidencePaths.mobile), 'tampered after extraction');
    }
    return fetcher(url, options);
  };
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, transport);
  assert.equal(result.reason, 'CONTENT_DIGEST_MISMATCH');
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration remains outside active workflow routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-evidence\.mjs/);
});


// CONFIG-11B.3-A: runner-format master route entrypoint, no active push trigger.
function routeEnvironment() {
  return {
    GITHUB_EVENT_NAME: 'push', GITHUB_REPOSITORY: expectedRepo,
    GITHUB_REPOSITORY_ID: String(expectedRepoId), GITHUB_REF: 'refs/heads/master',
    GITHUB_SHA: masterSha, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1',
  };
}

test('master route binds runner environment and exact event revision', () => {
  const { event } = masterFixture();
  const route = resolveMasterRoute(routeEnvironment(), event);
  assert.deepEqual(route, {
    revision: masterSha, runId: 123, runAttempt: 1, branch: 'master',
    contextName: 'nexus-sonar-context-' + masterSha,
    lcovName: 'nexus-sonar-preflight-lcov-' + masterSha,
  });
});

test('master route rejects foreign, stale, malformed and non-push runner environments', () => {
  const { event } = masterFixture();
  const env = routeEnvironment();
  for (const change of [
    { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/tags/master' },
    { GITHUB_REPOSITORY: 'foreign/general' }, { GITHUB_REPOSITORY_ID: '42' },
    { GITHUB_SHA: previousSha }, { GITHUB_SHA: masterSha + '\n' },
    { GITHUB_RUN_ID: '1e3' }, { GITHUB_RUN_ID: '9007199254740992' },
    { GITHUB_RUN_ATTEMPT: '0' }, { GITHUB_RUN_ATTEMPT: '01' },
    { GITHUB_RUN_ATTEMPT: undefined },
  ]) assert.equal(resolveMasterRoute({ ...env, ...change }, event), null);
  for (const change of [
    { forced: true }, { created: true }, { deleted: true },
    { after: previousSha }, { head_commit: { id: previousSha } },
  ]) assert.equal(resolveMasterRoute(env, { ...event, ...change }), null);
});

function routeCliFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-route-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const eventPath = path.join(root, 'event.json');
  writeFileSync(eventPath, JSON.stringify(masterFixture().event));
  const script = fileURLToPath(new URL('./sonar-master-route.mjs', import.meta.url));
  const run = (change = {}, args = []) => spawnSync(process.execPath, [script, ...args], {
    cwd: root, env: { ...routeEnvironment(), GITHUB_EVENT_PATH: eventPath, ...change },
    encoding: 'utf8', timeout: 10000, maxBuffer: 8192,
  });
  return { root, eventPath, run };
}

test('master route CLI emits only validated fixed GitHub output bindings', (t) => {
  const { run } = routeCliFixture(t);
  const result = run();
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, [
    'revision=' + masterSha, 'run-id=123', 'run-attempt=1',
    'context-name=nexus-sonar-context-' + masterSha,
    'lcov-name=nexus-sonar-preflight-lcov-' + masterSha,
    '',
  ].join('\n'));
});

test('master route CLI fails closed without outputs for invalid runner input or event file', (t) => {
  const { root, eventPath, run } = routeCliFixture(t);
  const assertBlocked = result => {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'MASTER_ROUTE_BLOCKED\n');
  };
  assertBlocked(run({ GITHUB_EVENT_NAME: 'pull_request' }));
  assertBlocked(run({ GITHUB_EVENT_PATH: 'event.json' }));
  assertBlocked(run({}, ['unexpected']));
  const link = path.join(root, 'link.json');
  symlinkSync(eventPath, link);
  assertBlocked(run({ GITHUB_EVENT_PATH: link }));
  writeFileSync(eventPath, 'invalid JSON');
  assertBlocked(run());
  writeFileSync(eventPath, Buffer.alloc(25 * 1024 * 1024 + 1));
  assertBlocked(run());
  rmSync(eventPath);
  assertBlocked(run());
});

test('master route CLI is invoked exactly once by the reviewed routing job', () => {
  assertDormant(workflow);
  assert.equal((workflow.match(/sonar-master-route\.mjs/g) || []).length, 1);
});
 + '{{ steps.route.outputs.run-id }}', '')));
});

test('coverage handoff is same-run exact-head with digest verification', () => {
  const { preflight, scanner } = splitWorkflow(workflow);
  assert.equal(preflight.split(reportName).length - 1, 2);
  assert.equal(scanner.split(reportName).length - 1, 1);
  assert.equal((workflow.match(/digest-mismatch: error/g) || []).length, 6);
  assertSameRunDownloadInputs(workflow);
  assertRawZipHandoff(preflight);
  assertLcovHandoff(preflight);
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

test('all checkouts use validated route revisions with full history and no persisted credentials', () => {
  const ref = 'ref: ' + '$' + '{{ needs.candidate-routing.outputs.revision }}';
  assert.equal(workflow.split(ref).length - 1, 4);
  assert.equal(workflow.split('ref: ' + '$' + '{{ steps.candidate.outputs.revision }}').length - 1, 1);
  assert.equal((workflow.match(/fetch-depth: 0/g) || []).length, 5);
  assert.equal((workflow.match(/persist-credentials: false/g) || []).length, 5);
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


test('preparation is credential-free and scanner cannot install or compile dependencies', () => {
  const { preflight, scanner } = splitWorkflow(workflow);
  const preparation = preflight.split('\n  analysis-preparation:\n')[1];
  assert.ok(preparation.includes('pnpm install --frozen-lockfile --ignore-scripts'));
  assert.ok(preparation.includes('pnpm --filter @g88/shared exec tsc -b'));
  assert.ok(preparation.includes('Data-only TypeScript configuration parity: $count'));
  assert.doesNotMatch(scanner, /pnpm|setup-node|tsc -b|npm install|cache:/);
  assert.ok(scanner.includes('sonar_type_context.py restore < "$context"'));
});

test('scanner requires same-head data context, digest and strict archive restore', () => {
  const { preflight, scanner } = splitWorkflow(workflow);
  const contextName = '$' + '{{ needs.candidate-routing.outputs.context-name }}';
  assert.equal(preflight.split(contextName).length - 1, 2);
  assert.equal(scanner.split(contextName).length - 1, 1);
  assert.ok(scanner.includes('EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}'));
  assert.ok(scanner.includes('/usr/bin/sha256sum --check --strict'));
  assert.ok(scanner.indexOf('sha256sum --check --strict') < scanner.indexOf('sonar_type_context.py restore'));
  assert.ok(scanner.indexOf('sonar_type_context.py restore') < scanner.indexOf('id: sonar-auth'));
});

test('scanner refuses a pre-existing tool cache and pins the verified download', () => {
  const { scanner } = splitWorkflow(workflow);
  assert.ok(scanner.includes('test ! -e "$RUNNER_TOOL_CACHE/sonar-scanner-cli" && test ! -L "$RUNNER_TOOL_CACHE/sonar-scanner-cli"'));
  assert.ok(scanner.indexOf('Reject pre-existing scanner tool cache') < scanner.indexOf('id: sonar-auth'));
  assert.ok(scanner.includes("scannerVersion: '8.5.0.16571'"));
  assert.ok(scanner.includes('scannerBinariesUrl: https://binaries.sonarsource.com/Distribution/sonar-scanner-cli'));
  assert.ok(scanner.includes("skipSignatureVerification: 'false'"));
});

test('scanner fails closed on returned organization and project before scan', () => {
  const { scanner } = splitWorkflow(workflow);
  assert.ok(scanner.includes('RETURNED_ORGANIZATION: ' + '$' + '{{ steps.sonar-auth.outputs.organization }}'));
  assert.ok(scanner.includes('RETURNED_PROJECT: ' + '$' + '{{ steps.sonar-auth.outputs.project-key }}'));
  assert.ok(scanner.includes('test "$RETURNED_ORGANIZATION" = valentingancheva1'));
  assert.ok(scanner.includes('test "$RETURNED_PROJECT" = ValentinGanchevA1_general'));
  assert.ok(scanner.indexOf('id: sonar-auth') < scanner.indexOf('Verify returned Sonar project binding'));
  assert.ok(scanner.indexOf('Verify returned Sonar project binding') < scanner.indexOf('SonarSource/sonarqube-scan-action@'));
  assert.ok(scanner.includes('-Dsonar.organization=valentingancheva1'));
  assert.ok(scanner.includes('-Dsonar.projectKey=ValentinGanchevA1_general'));
});


function assertContextHandoff(preflight) {
  const [producers, consumer] = preflight.split('\n  evidence-verification:\n');
  assert.ok(consumer);
  assert.ok(producers.includes('BEFORE_ROOT="$GITHUB_WORKSPACE" AFTER_ROOT="$roundtrip"'));
  assert.ok(producers.includes('sonar_type_context.py compare'));
  assert.ok(producers.includes('3< "$RUNNER_TEMP/context-before.json" 4< "$RUNNER_TEMP/context-after.json"'));
  assert.ok(producers.includes('context-sha256: ' + '$' + '{{ steps.context-digest.outputs.sha256 }}'));
  assert.doesNotMatch(producers, /Download same-run data-only context/);
  assert.ok(consumer.includes('Download same-run data-only context for handoff test'));
  const verification = namedStep(consumer, 'Verify context artifact round-trip');
  assert.ok(verification.includes('EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}'));
  assert.ok(verification.includes('[[ "$EXPECTED_CONTEXT_SHA256" =~ ^[0-9a-f]{64}$ ]]'));
  assert.ok(verification.includes('test -f "$context" && test ! -L "$context" && test -s "$context"'));
  assert.ok(verification.includes('"$EXPECTED_CONTEXT_SHA256" "$context" | /usr/bin/sha256sum --check --strict'));
}

test('preparation retains config parity and verifies context after both producers complete', () => {
  const { preflight } = splitWorkflow(workflow);
  assertContextHandoff(preflight);
  for (const fragment of [
    'EXPECTED_CONTEXT_SHA256: ' + '$' + '{{ needs.analysis-preparation.outputs.context-sha256 }}',
    '"$EXPECTED_CONTEXT_SHA256" "$context" | /usr/bin/sha256sum --check --strict',
  ]) {
    assert.throws(() => assertContextHandoff(preflight.replace(fragment, '')));
  }
});


// CONFIG-10E: synthetic master continuity contract, not an active event route.
const masterSha = 'a'.repeat(40);
const previousSha = 'b'.repeat(40);
const expectedRepo = 'ValentinGanchevA1/general';
const expectedRepoId = 1238636759;

function masterFixture() {
  const context = {
    eventName: 'push', repository: expectedRepo, repositoryId: expectedRepoId,
    ref: 'refs/heads/master', sha: masterSha, runId: 123,
  };
  const event = {
    repository: { full_name: expectedRepo, id: expectedRepoId, default_branch: 'master' },
    ref: 'refs/heads/master', before: previousSha, after: masterSha,
    created: false, deleted: false, forced: false, head_commit: { id: masterSha },
  };
  return { context, event };
}

function evidenceFixture(candidate) {
  const workflowRun = {
    id: candidate.runId, repository_id: expectedRepoId, head_repository_id: expectedRepoId,
    head_branch: 'master', head_sha: candidate.revision,
  };
  const artifact = (id, name) => ({
    id, name, expired: false, digest: 'sha256:' + 'c'.repeat(64),
    workflow_run: { ...workflowRun },
  });
  return {
    checkoutSha: candidate.revision, currentMasterSha: candidate.revision,
    context: artifact(1, candidate.contextName), lcov: artifact(2, candidate.lcovName),
  };
}

test('master model plans only the exact pushed commit and SHA-bound artifact names', () => {
  const { context, event } = masterFixture();
  assert.deepEqual(masterCandidate(context, event), {
    revision: masterSha, runId: 123, branch: 'master',
    contextName: 'nexus-sonar-context-' + masterSha,
    lcovName: 'nexus-sonar-preflight-lcov-' + masterSha,
  });
});

test('master model rejects PR, dispatch, tag and non-master contexts', () => {
  const { context, event } = masterFixture();
  for (const change of [
    { eventName: 'pull_request' }, { eventName: 'pull_request_target' },
    { eventName: 'workflow_dispatch' }, { eventName: 'workflow_run' },
    { ref: 'refs/heads/ci/sonar-vii-analysis-preflight' }, { ref: 'refs/tags/v1' },
  ]) {
    assert.equal(masterCandidate({ ...context, ...change }, event), null);
  }
  assert.equal(masterCandidate(context, { ...event, ref: 'refs/heads/other' }), null);
});

test('master model rejects foreign repository identity and changed default branch', () => {
  const { context, event } = masterFixture();
  for (const change of [{ repository: 'other/general' }, { repositoryId: 42 }]) {
    assert.equal(masterCandidate({ ...context, ...change }, event), null);
  }
  for (const change of [{ full_name: 'other/general' }, { id: 42 }, { default_branch: 'main' }]) {
    assert.equal(masterCandidate(context, { ...event, repository: { ...event.repository, ...change } }), null);
  }
});

test('master model rejects deleted, created, forced and incomplete push events', () => {
  const { context, event } = masterFixture();
  for (const change of [
    { created: true }, { deleted: true }, { forced: true }, { forced: undefined },
    { head_commit: null }, { head_commit: { id: previousSha } },
    { before: '0'.repeat(40) }, { before: masterSha }, { after: previousSha },
  ]) {
    assert.equal(masterCandidate(context, { ...event, ...change }), null);
  }
  assert.equal(masterCandidate(context, null), null);
});

test('master model rejects malformed revisions and run IDs', () => {
  const { context, event } = masterFixture();
  for (const sha of ['0'.repeat(40), masterSha + '\n', 'A'.repeat(40), '../master', undefined]) {
    assert.equal(masterCandidate({ ...context, sha }, event), null);
  }
  for (const runId of [0, -1, 1.5, '123', undefined]) {
    assert.equal(masterCandidate({ ...context, runId }, event), null);
  }
});

test('master evidence matches both same-run artifacts and current tip', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  assert.ok(candidate);
  assert.equal(matchesMasterEvidence(candidate, evidenceFixture(candidate)), true);
});

test('master evidence rejects stale master, checkout mismatch and missing evidence', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  for (const change of [
    { checkoutSha: previousSha }, { currentMasterSha: previousSha },
    { currentMasterSha: undefined }, { context: null }, { lcov: null },
  ]) {
    assert.equal(matchesMasterEvidence(candidate, { ...evidence, ...change }), false);
  }
  assert.equal(matchesMasterEvidence(null, evidence), false);
  assert.equal(matchesMasterEvidence(candidate, null), false);
});

test('master evidence rejects cross-run, cross-repository, expired and misnamed artifacts', () => {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  for (const key of ['context', 'lcov']) {
    const original = evidence[key];
    for (const change of [
      { id: 0 }, { expired: true }, { expired: undefined },
      { name: original.name + '-wrong' }, { digest: 'invalid' },
      { digest: original.digest + '\n' },
    ]) {
      assert.equal(matchesMasterEvidence(candidate, { ...evidence, [key]: { ...original, ...change } }), false);
    }
    for (const change of [
      { id: 999 }, { repository_id: 42 }, { head_repository_id: 42 },
      { head_branch: 'ci/sonar-vii-analysis-preflight' }, { head_sha: previousSha },
    ]) {
      const wrong = { ...original, workflow_run: { ...original.workflow_run, ...change } };
      assert.equal(matchesMasterEvidence(candidate, { ...evidence, [key]: wrong }), false);
    }
  }
  assert.equal(matchesMasterEvidence(candidate, {
    ...evidence, lcov: { ...evidence.lcov, id: evidence.context.id },
  }), false);
});

test('master continuity model cannot enable the existing workflow', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-continuity\.mjs/);
  const pushTrigger = '  push:\n    branches: [master]\n  pull_request:\n';
  const widened = workflow.replace('  pull_request:\n', pushTrigger);
  assert.throws(() => assertDormant(widened), /unexpected trigger section/);
});


// CONFIG-11B.1: executable evidence admission, still no active master event route.
const evidencePaths = {
  lcovArchive: 'lcov.zip',
  contextArchive: 'context.zip',
  backend: 'backend/coverage/lcov.sonar.info',
  mobile: 'mobile/coverage/lcov.sonar.info',
  context: 'nexus-sonar-context.tar.gz',
};

function admissionFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-admission-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { context, event } = masterFixture();
  const evidence = evidenceFixture(masterCandidate(context, event));
  const digests = {};
  for (const [key, relative] of Object.entries(evidencePaths)) {
    const filename = path.join(root, relative);
    const bytes = Buffer.from('synthetic-' + key);
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename, bytes);
    digests[key] = createHash('sha256').update(bytes).digest('hex');
  }
  evidence.lcov.digest = 'sha256:' + digests.lcovArchive;
  evidence.context.digest = 'sha256:' + digests.contextArchive;
  return { root, input: { context, event, evidence, producerDigests: {
    backend: digests.backend, mobile: digests.mobile, context: digests.context,
  } } };
}

test('master admission verifies all five artifact and inner file digests', async (t) => {
  const { root, input } = admissionFixture(t);
  assert.deepEqual(await masterEvidenceAdmission(input, root), {
    status: 'EVIDENCE_READY_FOR_REVIEW', revision: masterSha, runId: 123, verifiedFiles: 5,
  });
});

test('master admission rejects invalid event and stale tip before file verification', async (t) => {
  const { root, input } = admissionFixture(t);
  const event = { ...input.event, forced: true };
  assert.deepEqual(await masterEvidenceAdmission({ ...input, event }, root),
    { status: 'BLOCKED', reason: 'EVENT_IDENTITY' });
  const evidence = { ...input.evidence, currentMasterSha: previousSha };
  assert.deepEqual(await masterEvidenceAdmission({ ...input, evidence }, root),
    { status: 'BLOCKED', reason: 'REVISION_OR_ARTIFACT_IDENTITY' });
});

test('master admission rejects missing or malformed producer digests', async (t) => {
  const { root, input } = admissionFixture(t);
  for (const value of [undefined, '', 'f'.repeat(63), 'F'.repeat(64), '0'.repeat(64) + '\n']) {
    const producerDigests = { ...input.producerDigests, mobile: value };
    assert.deepEqual(await masterEvidenceAdmission({ ...input, producerDigests }, root),
      { status: 'BLOCKED', reason: 'INVALID_PRODUCER_DIGEST' });
  }
});

test('master admission rejects tampering of each archive or inner evidence file', async (t) => {
  for (const [key, relative] of Object.entries(evidencePaths)) {
    const { root, input } = admissionFixture(t);
    writeFileSync(path.join(root, relative), 'tampered-' + key);
    assert.deepEqual(await masterEvidenceAdmission(input, root),
      { status: 'BLOCKED', reason: 'CONTENT_DIGEST_MISMATCH' });
  }
});

test('master admission rejects missing, empty, directory and symlink evidence', async (t) => {
  for (const kind of ['missing', 'empty', 'directory', 'symlink']) {
    const { root, input } = admissionFixture(t);
    const filename = path.join(root, evidencePaths.backend);
    rmSync(filename);
    if (kind === 'empty') writeFileSync(filename, '');
    if (kind === 'directory') mkdirSync(filename);
    if (kind === 'symlink') symlinkSync(path.join(root, evidencePaths.mobile), filename);
    assert.deepEqual(await masterEvidenceAdmission(input, root),
      { status: 'BLOCKED', reason: 'EVIDENCE_UNAVAILABLE_OR_UNSAFE' });
  }
});

test('master admission cannot enable a scanner or bypass reviewed routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-admission\.mjs/);
});


// CONFIG-11B.2-B: authenticated metadata contract; synthetic HTTP transport only.
function metadataFixture() {
  const { context, event } = masterFixture();
  const candidate = masterCandidate(context, event);
  const evidence = evidenceFixture(candidate);
  const producer = {
    lcovId: evidence.lcov.id, contextId: evidence.context.id,
    lcovArchive: evidence.lcov.digest.slice(7), contextArchive: evidence.context.digest.slice(7),
    backend: 'd'.repeat(64), mobile: 'e'.repeat(64), context: 'f'.repeat(64),
  };
  return {
    input: { context: { ...context, runAttempt: 1 }, event, checkoutSha: candidate.revision, producer },
    run: { id: candidate.runId, run_attempt: 1, repository: { id: expectedRepoId },
      head_repository: { id: expectedRepoId }, event: 'push', head_branch: 'master',
      head_sha: candidate.revision, workflow_id: 443047749, path: '.github/workflows/sonarcloud.yml',
      status: 'in_progress' },
    list: { total_count: 2, artifacts: [evidence.lcov, evidence.context] },
    tip: { name: 'master', commit: { sha: candidate.revision } },
  };
}

function metadataTransport(fixture) {
  const requests = [];
  const root = 'https://api.github.com/repos/ValentinGanchevA1/general';
  const fetcher = async (url, options) => {
    requests.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token');
    assert.ok(options.signal instanceof AbortSignal);
    const routes = {
      [root + '/actions/runs/123']: fixture.run,
      [root + '/actions/runs/123/artifacts?per_page=100']: fixture.list,
      [root + '/branches/master']: fixture.tip,
    };
    assert.ok(Object.hasOwn(routes, url));
    return Response.json(routes[url]);
  };
  return { requests, fetcher };
}

test('master metadata binds fixed REST routes to run attempt and current producer IDs', async () => {
  const fixture = metadataFixture();
  const { requests, fetcher } = metadataTransport(fixture);
  const result = await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher);
  assert.equal(result.status, 'METADATA_READY_FOR_REVIEW');
  assert.equal(requests.length, 3);
  assert.deepEqual(result.producerDigests, { backend: 'd'.repeat(64), mobile: 'e'.repeat(64), context: 'f'.repeat(64) });
  assert.equal(result.evidence.currentMasterSha, masterSha);
});

test('master metadata rejects invalid inputs before any network request', async () => {
  const fixture = metadataFixture();
  for (const change of [
    { checkoutSha: previousSha },
    { context: { ...fixture.input.context, runAttempt: 0 } },
    { producer: { ...fixture.input.producer, lcovId: 0 } },
    { producer: { ...fixture.input.producer, contextArchive: 'bad' } },
  ]) {
    const { requests, fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata({ ...fixture.input, ...change }, 'synthetic-token', fetcher)).status, 'BLOCKED');
    assert.equal(requests.length, 0);
  }
  const { requests, fetcher } = metadataTransport(fixture);
  assert.equal((await acquireMasterMetadata(fixture.input, 'bad\nvalue', fetcher)).reason, 'INVALID_AUTH_INPUT');
  assert.equal(requests.length, 0);
});

test('master metadata rejects ASCII controls, whitespace and Unicode whitespace before fetch', async () => {
  const fixture = metadataFixture();
  const { fetcher, requests } = metadataTransport(fixture);
  const forbidden = [
    ...Array.from({ length: 33 }, (_, code) => String.fromCodePoint(code)),
    String.fromCodePoint(127),
    ...[0x00a0, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]
      .map(code => String.fromCodePoint(code)),
  ];
  for (const character of forbidden) {
    const result = await acquireMasterMetadata(fixture.input, 'synthetic' + character + 'token', fetcher);
    assert.equal(result.reason, 'INVALID_AUTH_INPUT', 'code point ' + character.codePointAt(0));
  }
  assert.equal(requests.length, 0);
});

test('master metadata rejects different run, attempt, workflow, event and revision', async () => {
  for (const change of [
    { id: 124 }, { run_attempt: 2 }, { event: 'pull_request' }, { head_branch: 'other' },
    { head_sha: previousSha }, { workflow_id: 99 }, { path: '.github/workflows/other.yml' },
    { head_repository: { id: 99 } }, { status: 'completed' },
  ]) {
    const fixture = metadataFixture();
    Object.assign(fixture.run, change);
    const { requests, fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'RUN_IDENTITY');
    assert.equal(requests.length, 1);
  }
});

test('master metadata rejects wrong upload IDs, digests and duplicate or paginated evidence', async () => {
  for (const change of [
    list => { list.artifacts[0].id = 999; },
    list => { list.artifacts[0].digest = 'sha256:' + '0'.repeat(64); },
    list => { list.artifacts[1] = list.artifacts[0]; },
    list => { list.total_count = 3; },
  ]) {
    const fixture = metadataFixture();
    change(fixture.list);
    const { fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'ARTIFACT_OUTPUT_MISMATCH');
  }
});

test('master metadata rejects stale remote tip, expired artifact and cross-run metadata', async () => {
  for (const change of [
    fixture => { fixture.tip.commit.sha = previousSha; },
    fixture => { fixture.list.artifacts[0].expired = true; },
    fixture => { fixture.list.artifacts[0].workflow_run.id = 124; },
    fixture => { fixture.list.artifacts[0].name = 'incorrect'; },
  ]) {
    const fixture = metadataFixture();
    change(fixture);
    const { fetcher } = metadataTransport(fixture);
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', fetcher)).reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  }
});

test('master metadata fails closed on HTTP errors, malformed and oversized JSON', async () => {
  const fixture = metadataFixture();
  for (const response of [
    new Response('forbidden', { status: 403 }),
    new Response('invalid json'),
    new Response('x'.repeat(1024 * 1024 + 1)),
  ]) {
    assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', async () => response)).reason, 'METADATA_UNAVAILABLE');
  }
  assert.equal((await acquireMasterMetadata(fixture.input, 'synthetic-token', async () => { throw new Error('transport failed'); })).reason, 'METADATA_UNAVAILABLE');
});

test('master metadata remains outside active workflow routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-metadata\.mjs/);
});


// CONFIG-11B.2-C: actual Python ZIP extraction, synthetic GitHub transport.
function integrationFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-integration-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const python = [
    'import zipfile',
    'with zipfile.ZipFile("lcov.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:',
    '    z.writestr("backend/coverage/lcov.sonar.info", b"backend-fixture")',
    '    z.writestr("mobile/coverage/lcov.sonar.info", b"mobile-fixture")',
    'with zipfile.ZipFile("context.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:',
    '    z.writestr("nexus-sonar-context.tar.gz", b"context-fixture")',
  ].join('\n');
  const result = spawnSync('/usr/bin/python3', ['-I', '-B', '-c', python], {
    cwd: root, env: {}, encoding: 'utf8', timeout: 10000, maxBuffer: 8192,
  });
  assert.equal(result.status, 0, 'synthetic ZIP creation failed');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const fixture = metadataFixture();
  const producer = fixture.input.producer;
  producer.lcovArchive = hash(readFileSync(path.join(root, 'lcov.zip')));
  producer.contextArchive = hash(readFileSync(path.join(root, 'context.zip')));
  producer.backend = hash('backend-fixture');
  producer.mobile = hash('mobile-fixture');
  producer.context = hash('context-fixture');
  fixture.list.artifacts.find(x => x.id === producer.lcovId).digest = 'sha256:' + producer.lcovArchive;
  fixture.list.artifacts.find(x => x.id === producer.contextId).digest = 'sha256:' + producer.contextArchive;
  return { root, fixture };
}

function stagedDirectories(root) {
  return readdirSync(root).filter(name => name.startsWith('master-evidence-'));
}

test('master integration verifies real ZIP extraction and five file digests with two metadata reads', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
  assert.equal(result.status, 'EVIDENCE_READY_FOR_REVIEW');
  assert.equal(result.verifiedFiles, 5);
  assert.equal(result.revision, masterSha);
  assert.equal(requests.length, 6);
  assert.deepEqual(stagedDirectories(root), [path.basename(result.directory)]);
  assert.equal(readFileSync(path.join(result.directory, evidencePaths.backend), 'utf8'), 'backend-fixture');
});

test('master integration rejects stale initial metadata without extracting archives', async (t) => {
  const { root, fixture } = integrationFixture(t);
  fixture.tip.commit.sha = previousSha;
  const { fetcher } = metadataTransport(fixture);
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
  assert.equal(result.reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration rejects altered ZIP and mismatching producer inner digest', async (t) => {
  for (const kind of ['archive', 'inner']) {
    const { root, fixture } = integrationFixture(t);
    if (kind === 'archive') writeFileSync(path.join(root, 'lcov.zip'), 'tampered');
    else fixture.input.producer.mobile = '0'.repeat(64);
    const { fetcher, requests } = metadataTransport(fixture);
    const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, fetcher);
    assert.equal(result.reason, 'ZIP_VERIFICATION_FAILED');
    assert.equal(requests.length, 3);
    assert.deepEqual(stagedDirectories(root), []);
  }
});

test('master integration rechecks metadata after extraction and removes stale evidence', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const transport = (url, options) => {
    if (requests.length === 5) fixture.tip.commit.sha = previousSha;
    return fetcher(url, options);
  };
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, transport);
  assert.equal(result.reason, 'REVISION_OR_ARTIFACT_IDENTITY');
  assert.equal(requests.length, 6);
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration detects staged content changes before final admission', async (t) => {
  const { root, fixture } = integrationFixture(t);
  const { fetcher, requests } = metadataTransport(fixture);
  const transport = (url, options) => {
    if (requests.length === 3) {
      const [directory] = stagedDirectories(root);
      writeFileSync(path.join(root, directory, evidencePaths.mobile), 'tampered after extraction');
    }
    return fetcher(url, options);
  };
  const result = await prepareMasterEvidence(fixture.input, 'synthetic-token', root, transport);
  assert.equal(result.reason, 'CONTENT_DIGEST_MISMATCH');
  assert.deepEqual(stagedDirectories(root), []);
});

test('master integration remains outside active workflow routing', () => {
  assertDormant(workflow);
  assert.doesNotMatch(workflow, /sonar-master-evidence\.mjs/);
});


// CONFIG-11B.3-A: runner-format master route entrypoint, no active push trigger.
function routeEnvironment() {
  return {
    GITHUB_EVENT_NAME: 'push', GITHUB_REPOSITORY: expectedRepo,
    GITHUB_REPOSITORY_ID: String(expectedRepoId), GITHUB_REF: 'refs/heads/master',
    GITHUB_SHA: masterSha, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1',
  };
}

test('master route binds runner environment and exact event revision', () => {
  const { event } = masterFixture();
  const route = resolveMasterRoute(routeEnvironment(), event);
  assert.deepEqual(route, {
    revision: masterSha, runId: 123, runAttempt: 1, branch: 'master',
    contextName: 'nexus-sonar-context-' + masterSha,
    lcovName: 'nexus-sonar-preflight-lcov-' + masterSha,
  });
});

test('master route rejects foreign, stale, malformed and non-push runner environments', () => {
  const { event } = masterFixture();
  const env = routeEnvironment();
  for (const change of [
    { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/tags/master' },
    { GITHUB_REPOSITORY: 'foreign/general' }, { GITHUB_REPOSITORY_ID: '42' },
    { GITHUB_SHA: previousSha }, { GITHUB_SHA: masterSha + '\n' },
    { GITHUB_RUN_ID: '1e3' }, { GITHUB_RUN_ID: '9007199254740992' },
    { GITHUB_RUN_ATTEMPT: '0' }, { GITHUB_RUN_ATTEMPT: '01' },
    { GITHUB_RUN_ATTEMPT: undefined },
  ]) assert.equal(resolveMasterRoute({ ...env, ...change }, event), null);
  for (const change of [
    { forced: true }, { created: true }, { deleted: true },
    { after: previousSha }, { head_commit: { id: previousSha } },
  ]) assert.equal(resolveMasterRoute(env, { ...event, ...change }), null);
});

function routeCliFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus-master-route-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const eventPath = path.join(root, 'event.json');
  writeFileSync(eventPath, JSON.stringify(masterFixture().event));
  const script = fileURLToPath(new URL('./sonar-master-route.mjs', import.meta.url));
  const run = (change = {}, args = []) => spawnSync(process.execPath, [script, ...args], {
    cwd: root, env: { ...routeEnvironment(), GITHUB_EVENT_PATH: eventPath, ...change },
    encoding: 'utf8', timeout: 10000, maxBuffer: 8192,
  });
  return { root, eventPath, run };
}

test('master route CLI emits only validated fixed GitHub output bindings', (t) => {
  const { run } = routeCliFixture(t);
  const result = run();
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, [
    'revision=' + masterSha, 'run-id=123', 'run-attempt=1',
    'context-name=nexus-sonar-context-' + masterSha,
    'lcov-name=nexus-sonar-preflight-lcov-' + masterSha,
    '',
  ].join('\n'));
});

test('master route CLI fails closed without outputs for invalid runner input or event file', (t) => {
  const { root, eventPath, run } = routeCliFixture(t);
  const assertBlocked = result => {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'MASTER_ROUTE_BLOCKED\n');
  };
  assertBlocked(run({ GITHUB_EVENT_NAME: 'pull_request' }));
  assertBlocked(run({ GITHUB_EVENT_PATH: 'event.json' }));
  assertBlocked(run({}, ['unexpected']));
  const link = path.join(root, 'link.json');
  symlinkSync(eventPath, link);
  assertBlocked(run({ GITHUB_EVENT_PATH: link }));
  writeFileSync(eventPath, 'invalid JSON');
  assertBlocked(run());
  writeFileSync(eventPath, Buffer.alloc(25 * 1024 * 1024 + 1));
  assertBlocked(run());
  rmSync(eventPath);
  assertBlocked(run());
});

test('master route CLI is invoked exactly once by the reviewed routing job', () => {
  assertDormant(workflow);
  assert.equal((workflow.match(/sonar-master-route\.mjs/g) || []).length, 1);
});
