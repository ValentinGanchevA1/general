import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

function stepCondition(name) {
  const block = stepBody(name);
  const match = block.match(/\n        if: >-\n((?:          .*\n)+)/);
  assert.ok(match, `No explicit multiline guard for ${name}`);
  return match[1].trim().replace(/\s+/g, ' ');
}

describe('Android Play Release safety policy', () => {
  it('does not sign or publish merely because a version tag was pushed', () => {
    assert.doesNotMatch(source, /^  push:/mu);
    assert.match(source, /^  workflow_dispatch:/mu);
    assert.equal(
      stepCondition('Publish to Google Play'),
      "github.event_name == 'workflow_dispatch' && inputs.publish == true && env.HAS_PLAY_SA == 'true'",
    );
  });

  it('defaults to build only and always reports skipped Play upload', () => {
    assert.match(source, /\n      publish:\n[\s\S]*?default: false/);
    assert.equal(
      stepCondition('Note when publish was skipped'),
      "github.event_name != 'workflow_dispatch' || inputs.publish != true || env.HAS_PLAY_SA != 'true'",
    );
  });

  it('checks public-track legal approval even for build-only signing before release secrets and bundle creation', () => {
    const legal = stepBody('Guard public legal URLs');
    assert.doesNotMatch(legal, /^\s*if:/mu);
    assert.match(legal, /NEXA_PLAY_TRACK: \$\{\{ inputs\.track \|\| 'alpha' \}\}/);
    assert.match(legal, /NEXUS_TERMS_VERSION: \$\{\{ vars\.NEXUS_TERMS_VERSION \}\}/);
    assert.match(legal, /NEXUS_TERMS_SHA256: \$\{\{ vars\.NEXUS_TERMS_SHA256 \}\}/);
    assert.match(legal, /run: node scripts\/check-production-legal-urls\.mjs/);
    assert.ok(source.indexOf('name: Guard public legal URLs') < source.indexOf('name: Guard required release secrets'));
    assert.ok(source.indexOf('name: Guard public legal URLs') < source.indexOf('name: Build signed release AAB'));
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

  it('requires verifiable AAB signature and rejects debug certificates', () => {
    const signature = stepBody('Verify the AAB is signed with a non-debug certificate');
    assert.match(signature, /jarsigner -verify "\$AAB"/);
    assert.match(signature, /jar verified\./);
    assert.match(signature, /keytool -printcert -jarfile "\$AAB"/);
    assert.match(signature, /Android Debug/);
    assert.match(signature, /exit 1/);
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
    assert.match(apkSource, /name: Publish GitHub Release\n        if: inputs\.publish_release == true/u);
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
