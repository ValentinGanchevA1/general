import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { rootCertificates } from 'node:tls';
import { verifyDebugCertificate } from './verify-qa-apk.mjs';

const source = readFileSync(
  fileURLToPath(new URL('../../.github/workflows/android-release.yml', import.meta.url)),
  'utf8',
).replace(/\r\n/g, '\n');

function stepBody(name) {
  const header = `      - name: ${name}\n`;
  const start = source.indexOf(header);
  assert.notEqual(start, -1, `Missing Android AAB workflow step: ${name}`);
  const next = source.indexOf('\n      - name: ', start + header.length);
  return source.slice(start, next === -1 ? source.length : next);
}

const publicationGuard = (input) =>
  "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/master' && inputs.sign_release == true && inputs." +
  input + " == true && vars.NEXUS_ANDROID_SIGNING_ENABLED == 'true' && vars.NEXUS_ANDROID_PUBLISHING_ENABLED == 'true'";

function jobBody(workflow, job) {
  const match = workflow.match(new RegExp('^  ' + job + ':\\n[\\s\\S]*?(?=^  [a-z][a-z_-]*:\\n|(?![\\s\\S]))', 'mu'));
  assert.ok(match, 'Missing job: ' + job);
  return match[0];
}

function validatePublication(workflow, signer, input, environment, permission, artifact) {
  const active = withoutComments(workflow);
  const signing = jobBody(active, signer);
  const publishing = jobBody(active, 'publish');
  assert.match(active, /^permissions:\n  contents: read$/mu);
  assert.match(signing, /^    permissions:\n      contents: read$/mu);
  assert.doesNotMatch(signing, /contents:\s*write|PLAY_SERVICE_ACCOUNT_JSON|upload-google-play|action-gh-release/u);
  assert.ok(publishing.includes('    needs: ' + signer + '\n'));
  assert.ok(publishing.includes('    if: ' + publicationGuard(input) + '\n'));
  assert.ok(publishing.includes('    environment: ' + environment + '\n'));
  assert.ok(publishing.includes('    permissions:\n      contents: ' + permission + '\n'));
  assert.doesNotMatch(publishing, /ANDROID_UPLOAD_KEYSTORE|ANDROID_UPLOAD_STORE_PASSWORD|ANDROID_UPLOAD_KEY_PASSWORD|RELEASE_STORE_|GOOGLE_SERVICES_JSON|NEXA_MAPTILER_API_KEY/u);
  assert.ok(publishing.includes('artifact-ids: ' + '$' + '{{ needs.' + signer + '.outputs.artifact_id }}'));
  assert.ok(publishing.includes('EXPECTED_SHA256: ' + '$' + '{{ needs.' + signer + '.outputs.artifact_sha256 }}'));
  assert.match(publishing, /sha256sum --check --strict/u);
  assert.ok(publishing.includes('EXPECTED_ARTIFACT_ID: ' + '$' + '{{ needs.' + signer + '.outputs.artifact_id }}'));
  assert.ok(publishing.indexOf('name: Validate artifact handoff metadata') >= 0);
  assert.ok(publishing.indexOf('name: Validate artifact handoff metadata') < publishing.indexOf('name: Download exact signed artifact'));
  assert.ok(publishing.indexOf('name: Download exact signed artifact') < publishing.indexOf('name: Verify artifact handoff digest'));
  assert.match(publishing, /\[\[ "\$EXPECTED_ARTIFACT_ID" =~ \^\[1-9\]\[0-9\]\{0,14\}\$ \]\]/u);
  assert.ok(publishing.includes('release-artifact/' + artifact));
  assert.match(signing, /id: upload/u);
  assert.match(signing, /id: digest/u);
  assert.match(signing, /if-no-files-found: error/u);
}

describe('Android Play Release safety policy', () => {
  it('does not sign or publish merely because a version tag was pushed', () => {
    assert.doesNotMatch(source, /^  push:/mu);
    assert.match(source, /^  workflow_dispatch:/mu);
    validatePublication(source, 'release', 'publish', 'android-play-publishing', 'read', 'app-release.aab');
  });

  it('defaults to build only and keeps Play credentials out of the signing job', () => {
    assert.match(source, /\n      publish:\n[\s\S]*?default: false/);
    const publishing = jobBody(source, 'publish');
    assert.match(publishing, /name: Guard production legal URLs/u);
    assert.match(publishing, /name: Require Play publication credential/u);
    assert.match(publishing, /name: Publish to Google Play/u);
    assert.ok(publishing.indexOf('name: Guard production legal URLs') < publishing.indexOf('name: Publish to Google Play'));
  });

  it('uses the production Android version in the app and Sentry release metadata', () => {
    const appConstants = readFileSync(
      new URL('../../apps/mobile/src/constants/app.ts', import.meta.url),
      'utf8',
    );
    const appGradle = readFileSync(
      new URL('../../apps/mobile/android/app/build.gradle', import.meta.url),
      'utf8',
    );
    const nativeVersion = appGradle.match(
      /versionName\(\s*nexusWorldsQaApplicationId\s*\?\s*"[^"]+"\s*:\s*"([^"]+)"\s*\)/,
    )?.[1];
    const appVersion = appConstants.match(/export const APP_VERSION = '([^']+)'/)?.[1];
    const sentryVersion = stepBody('Resolve and validate version code')
      .match(/SENTRY_RELEASE=com\.g88@([^+\s]+)\+\$VERSION_CODE/)?.[1];

    assert.ok(nativeVersion, 'Missing production Android versionName');
    assert.equal(appVersion, nativeVersion, 'APP_VERSION must match the production versionName');
    assert.equal(sentryVersion, nativeVersion, 'Sentry upload release must match versionName');
  });

  it('requires the approved AAB signer before artifact upload and again before publication', () => {
    const signing = jobBody(source, 'release');
    const publishing = jobBody(source, 'publish');
    for (const job of [signing, publishing]) {
      assert.match(job, /EXPECTED_UPLOAD_CERT_SHA256: \$\{\{ vars\.NEXUS_ANDROID_UPLOAD_CERT_SHA256 \}\}/u);
      assert.match(job, /java (?:\.\.\/\.\.\/)?scripts\/ci\/VerifyAabSigner\.java/u);
    }
    assert.ok(signing.indexOf('VerifyAabSigner.java') < signing.indexOf('name: Upload AAB artifact'));
    assert.ok(publishing.indexOf('VerifyAabSigner.java') < publishing.indexOf('name: Publish to Google Play'));
  });
});

const ciSource = readFileSync(new URL('../../.github/workflows/android-build.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const apkSource = readFileSync(new URL('../../.github/workflows/android-apk.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const releaseGuard = "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/master' && inputs.sign_release == true && vars.NEXUS_ANDROID_SIGNING_ENABLED == 'true'";

function withoutComments(workflow) {
  return workflow.split('\n').filter(line => !line.trimStart().startsWith('#')).join('\n');
}

function eventNames(workflow) {
  const block = workflow.slice(workflow.indexOf('on:\n'), workflow.indexOf('\npermissions:'));
  return [...block.matchAll(/^  ([a-z_]+):/gmu)].map(match => match[1]);
}

function validateAutomaticWorkflow(workflow) {
  const active = withoutComments(workflow);
  assert.deepEqual(eventNames(active), ['workflow_dispatch', 'push', 'pull_request']);
  assert.doesNotMatch(active, /\bsecrets\s*[.\[]|\btoJSON\s*\(\s*secrets/iu);
  assert.doesNotMatch(active, /^\s*environment:/mu);
  assert.doesNotMatch(active, /RELEASE_STORE_|ANDROID_UPLOAD_|PLAY_SERVICE_ACCOUNT_JSON|contents:\s*write/u);
  assert.match(active, /persist-credentials: false/u);
  assert.match(active, /API_HOST: android-ci\.invalid/u);
  assert.match(active, /NEXUS_WORLDS_QA: "1"/u);
  assert.match(active, /-PnexusWorldsQaApplicationId=true/u);
  assert.match(active, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/u);
  assert.match(active, /EXPECTED_SOURCE_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/u);
  assert.doesNotMatch(active, /github\.head_ref/u);
  assert.match(active, /node \.\.\/\.\.\/scripts\/ci\/verify-qa-apk\.mjs/u);
  assert.match(active, /qa-apk-metadata\.json\n          if-no-files-found: error/u);
  assert.match(active, /name: nexus-credential-free-qa-apk/u);
}

function validateSigningWorkflow(workflow, job) {
  const active = withoutComments(workflow);
  assert.deepEqual(eventNames(active), ['workflow_dispatch']);
  assert.match(active, /sign_release:\n        description:[^\n]+\n        type: boolean\n        required: true\n        default: false/u);
  const jobStart = active.indexOf('  ' + job + ':\n');
  assert.ok(jobStart >= 0);
  const jobHeader = active.slice(jobStart, active.indexOf('    steps:', jobStart));
  assert.ok(jobHeader.includes('    if: ' + releaseGuard + '\n'));
  assert.ok(jobHeader.includes('    environment: android-release-signing\n'));
  assert.match(active, /persist-credentials: false/u);
  assert.match(active, /name: Remove release signing material\n        if: always\(\)/u);
  assert.doesNotMatch(active.slice(0, jobStart), /\bsecrets\s*[.\[]/u);
}

describe('Android CI and release signing isolation', () => {
  it('automatic builds cannot reference signing or provider secrets', () => {
    validateAutomaticWorkflow(ciSource);
  });
  it('both release signing jobs require manual master dispatch, explicit opt-in and owner enablement', () => {
    validateSigningWorkflow(apkSource, 'apk');
    validateSigningWorkflow(source, 'release');
  });
  it('GitHub Release publication is separate from signing and defaults off', () => {
    assert.match(apkSource, /publish_release:\n        description:[^\n]+\n        type: boolean\n        required: true\n        default: false/u);
    validatePublication(apkSource, 'apk', 'publish_release', 'android-github-publishing', 'write', 'app-release.apk');
    assert.match(jobBody(apkSource, 'publish'), /name: Publish GitHub Release/u);
    assert.match(apkSource, /\[\[ "\$APK_SHA256" == "\$EXPECTED_UPLOAD_CERT_SHA256" \]\]/u);
    assert.match(apkSource, /name: Verify the APK upload certificate/u);
    assert.match(apkSource, /\[\[ "\$APK_SHA256" == "\$KEY_SHA256" \]\]/u);
    assert.match(apkSource, /\[\[ "\$APK_SHA256" != "\$DEBUG_SHA256" \]\]/u);
  });
  it('policy rejects reintroduced credentials, production package or permissive signing triggers', () => {
    assert.throws(() => validateAutomaticWorkflow(ciSource + '\n          X: ' + '$' + '{{ secrets.EXAMPLE }}'));
    assert.throws(() => validateAutomaticWorkflow(ciSource.replace('android-ci.invalid', 'api.g88.app')));
    assert.throws(() => validateAutomaticWorkflow(ciSource.replace('-PnexusWorldsQaApplicationId=true', '')));
    assert.throws(() => validateSigningWorkflow(apkSource.replace('inputs.sign_release == true && ', ''), 'apk'));
    assert.throws(() => validateSigningWorkflow(source.replace('  workflow_dispatch:', '  push:\n  workflow_dispatch:'), 'release'));
    assert.throws(() => validateSigningWorkflow(source.replace('    environment: android-release-signing', ''), 'release'));
    const validate = (workflow) => validatePublication(workflow, 'release', 'publish', 'android-play-publishing', 'read', 'app-release.aab');
    assert.throws(() => validate(source.replace("    environment: android-play-publishing", "    environment: android-release-signing")));
    assert.throws(() => validate(source.replace("inputs.publish == true && ", "")));
    assert.throws(() => validate(source.replace("      contents: read", "      contents: write")));
    assert.throws(() => validate(source.replace("sha256sum --check --strict", "echo unchecked")));
    assert.throws(() => validate(source.replace("name: Validate artifact handoff metadata", "name: Omit metadata guard")));
    assert.throws(() => validate(source.replace('^[1-9][0-9]{0,14}$', '.*')));
    assert.throws(() => validate(source.replace("    name: Signed AAB", "    name: Signed AAB\n    env: { PLAY_SERVICE_ACCOUNT_JSON: unsafe }")));
  });
});

describe('QA APK certificate verification', () => {
  const [certificate, otherCertificate] = rootCertificates;
  const der = new X509Certificate(certificate).raw;
  const output = (pem, label = 'Signer #1') => [
    'Verifies', 'Number of signers: 1', label + ' certificate DN: fixture', pem, '',
  ].join('\n');

  it('accepts a single matching DER certificate independently of the digest label and CRLF', () => {
    const expected = createHash('sha256').update(der).digest('hex');
    assert.equal(verifyDebugCertificate(output(certificate), der), expected);
    const sdkRange = output(certificate, 'Signer (minSdkVersion=24, maxSdkVersion=32)');
    assert.equal(verifyDebugCertificate(sdkRange.replaceAll('\n', '\r\n'), der), expected);
  });

  it('rejects a different certificate even if the printed digest is the expected one', () => {
    const expected = createHash('sha256').update(der).digest('hex');
    const forgedDigest = `Signer #1 certificate SHA-256 digest: ${expected}`;
    assert.throws(() => verifyDebugCertificate(output(otherCertificate) + forgedDigest, der), /does not match/u);
  });

  it('rejects absent, duplicate, malformed and ambiguous certificates', () => {
    const valid = output(certificate);
    for (const invalid of [
      '', output(''), output('-----BEGIN CERTIFICATE-----\nmalformed'), output(certificate + '\n' + certificate),
      valid.replace('Number of signers: 1', 'Number of signers: 2'), valid + 'Number of signers: 1\n',
      valid + '-----BEGIN CERTIFICATE-----\n',
    ]) {
      assert.throws(() => verifyDebugCertificate(invalid, der));
    }
  });
});


// Execute the actual Bash from the release workflows against local inert fixtures.
// This is not a signed build or a publication workflow dispatch.
function handoffShell(workflow, step) {
  const block = jobBody(workflow, 'publish');
  const start = block.indexOf('      - name: ' + step + '\n');
  assert.ok(start >= 0, 'Missing handoff step: ' + step);
  const next = block.indexOf('\n      - name: ', start + 1);
  const body = block.slice(start, next < 0 ? block.length : next);
  const run = body.indexOf('        run: |\n');
  assert.ok(run >= 0, 'Missing Bash body: ' + step);
  return body.slice(run + '        run: |\n'.length).split('\n')
    .map(line => line.replace(/^ {10}/u, '')).join('\n');
}

describe('Executable artifact handoff policy', () => {
  for (const [workflow, artifact] of [[apkSource, 'app-release.apk'], [source, 'app-release.aab']]) {
    it('fails closed before download and verifies exact bytes for ' + artifact, () => {
      const dir = mkdtempSync(join(tmpdir(), 'nexus-handoff-'));
      const bytes = 'disposable artifact handoff fixture';
      const digest = createHash('sha256').update(bytes).digest('hex');
      const run = (step, id, hash) => spawnSync('bash', ['-c', handoffShell(workflow, step)], {
        cwd: dir, env: { PATH: process.env.PATH, EXPECTED_ARTIFACT_ID: id, EXPECTED_SHA256: hash },
        encoding: 'utf8',
      }).status;
      const preflight = 'Validate artifact handoff metadata';
      const verify = 'Verify artifact handoff digest';
      try {
        assert.equal(run(preflight, '12345678901', digest), 0);
        for (const id of ['', '0', '01', '1,2', '1suffix', '-1', '1.0', ' 1', '9007199254740993']) {
          assert.equal(run(preflight, id, digest), 1, 'accepted invalid ID: ' + id);
        }
        for (const hash of ['', 'bad', 'A'.repeat(64)]) {
          assert.equal(run(preflight, '123', hash), 1);
        }
        assert.equal(run(verify, '123', digest), 1);
        mkdirSync(join(dir, 'release-artifact'));
        assert.equal(run(preflight, '123', digest), 1);
        const file = join(dir, 'release-artifact', artifact);
        writeFileSync(file, bytes);
        assert.equal(run(verify, '123', digest), 0);
        assert.equal(run(verify, '123', '0'.repeat(64)), 1);
        writeFileSync(file, 'changed bytes');
        assert.equal(run(verify, '123', digest), 1);
        rmSync(file);
        writeFileSync(join(dir, 'target'), bytes);
        symlinkSync(join(dir, 'target'), file);
        assert.equal(run(verify, '123', digest), 1);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});


describe('Real QA AAB rehearsal isolation', () => {
  const rehearsal = readFileSync(new URL('../../.github/workflows/android-aab-qa-rehearsal.yml', import.meta.url), 'utf8');
  const validate = (workflow) => {
    const active = withoutComments(workflow);
    assert.deepEqual(eventNames(active), ['pull_request']);
    assert.match(active, /^permissions:\n  contents: read$/mu);
    assert.doesNotMatch(active, /\bsecrets\s*[.\[]|\btoJSON\s*\(\s*secrets|^\s*environment:|contents:\s*write|upload-google-play|action-gh-release|ANDROID_UPLOAD_|RELEASE_STORE_/imu);
    assert.match(active, /API_HOST: android-ci\.invalid/u);
    assert.match(active, /NEXUS_WORLDS_QA: "1"/u);
    assert.match(active, /-PnexusWorldsQaApplicationId=true/u);
    assert.match(active, /gradlew bundleRelease/u);
    assert.match(active, /keytool -genkeypair/u);
    assert.match(active, /git restore --source=HEAD -- android\/app\/debug\.keystore/u);
    assert.match(active, /java -jar "\$TOOL" validate --bundle="\$AAB"/u);
    assert.match(active, /378b5434cd1378bef6b2bc527b8c7f0ff2584b273830335bce54d6d0813c8584/u);
    assert.match(active, /artifact-ids: \$\{\{ needs\.build\.outputs\.artifact_id \}\}/u);
    assert.match(active, /java scripts\/ci\/VerifyAabSigner\.java release-artifact\/app-release\.aab/u);
    assert.match(active, /verify-qa-aab\.py --handoff/u);
    assert.match(active, /persist-credentials: false/u);
  };
  it('uses only disposable PR QA build and verification steps', () => validate(rehearsal));
  it('rejects production credentials, unsafe triggers or missing QA identity', () => {
    assert.throws(() => validate(rehearsal.replace('android-ci.invalid', 'api.g88.app')));
    assert.throws(() => validate(rehearsal.replace('-PnexusWorldsQaApplicationId=true', '')));
    assert.throws(() => validate(rehearsal.replace('  pull_request:', '  push:\n  pull_request:')));
    assert.throws(() => validate(rehearsal + '\n    environment: android-release-signing'));
    assert.throws(() => validate(rehearsal + '\n          VALUE: ' + '$' + '{{ secrets.EXAMPLE }}'));
  });
});
