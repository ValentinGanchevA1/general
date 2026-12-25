import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const bundleEntry = 'assets/index.android.bundle';
const packageName = 'com.g88.qa';
const forbiddenMediaPermissions = new Set([
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.WRITE_EXTERNAL_STORAGE',
]);

// Inspect packaged permissions independently from AGP's merged-manifest gate.
export function verifyQaPermissions(output) {
  const lines = output.split(/\r?\n/u).map(line => line.trim());
  const packages = lines.filter(line => line.startsWith('package:'));
  if (packages.length !== 1 || packages[0] !== `package: ${packageName}`) {
    throw new Error('Expected permissions output for the isolated QA package');
  }
  const permissions = new Set();
  for (const line of lines.filter(line => line.startsWith('uses-permission'))) {
    const match = /^uses-permission(?:-sdk-(?:\d+|m))?: name='([^']+)'(?:\s.*)?$/u.exec(line);
    if (!match) throw new Error('Unrecognized aapt permission output');
    permissions.add(match[1]);
  }
  if (!permissions.has('android.permission.INTERNET')) {
    throw new Error('Expected INTERNET in packaged QA permissions');
  }
  for (const permission of permissions) {
    if (forbiddenMediaPermissions.has(permission)) {
      throw new Error(`Forbidden packaged QA permission: ${permission}`);
    }
  }
}

export function verifyDebugCertificate(output, expectedDer) {
  const lines = output.split(/\r?\n/u);
  const signerCounts = lines.filter(line => line.startsWith('Number of signers:'));
  if (signerCounts.length !== 1 || signerCounts[0] !== 'Number of signers: 1') {
    throw new Error('Expected exactly one verified APK signer');
  }
  const certificates = output.match(/-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n)+-----END CERTIFICATE-----/gu);
  if (certificates?.length !== 1 || lines.filter(line => line === '-----BEGIN CERTIFICATE-----' || line === '-----END CERTIFICATE-----').length !== 2) {
    throw new Error('Expected exactly one complete APK signing certificate');
  }
  const actual = new X509Certificate(certificates[0]);
  const expected = new X509Certificate(expectedDer);
  if (!actual.raw.equals(expected.raw)) {
    throw new Error('APK signer does not match the repository debug certificate');
  }
  return createHash('sha256').update(actual.raw).digest('hex');
}

async function main(apk, aapt, apksigner) {
  const env = process.env;
  const toolEnv = { JAVA_HOME: env.JAVA_HOME, LC_ALL: 'C', PATH: '/usr/bin:/bin' };
  const run = (file, args) => execFileSync(file, args, { env: toolEnv });
  const checkedOutSha = run('/usr/bin/git', ['rev-parse', 'HEAD']).toString().trim();
  if (!/^[a-f0-9]{40}$/u.test(checkedOutSha) || checkedOutSha !== env.EXPECTED_SOURCE_SHA) {
    throw new Error('APK build checkout does not match the expected source commit');
  }

  const packageLines = run(aapt, ['dump', 'badging', apk]).toString().split('\n')
    .filter(line => line.startsWith('package:'));
  if (packageLines.length !== 1 || !packageLines[0].startsWith(`package: name='${packageName}' `)) {
    throw new Error(`APK must have the isolated package ${packageName}`);
  }
  verifyQaPermissions(run(aapt, ['dump', 'permissions', apk]).toString());
  const entries = run('/usr/bin/unzip', ['-Z1', apk]).toString().trimEnd().split('\n');
  if (entries.filter(entry => entry === bundleEntry).length !== 1) {
    throw new Error(`Expected exactly one ${bundleEntry}`);
  }
  const bundle = execFileSync('/usr/bin/unzip', ['-p', apk, bundleEntry], { env: toolEnv, maxBuffer: 64 * 1024 * 1024 });
  if (bundle.length === 0) throw new Error('Embedded JS bundle is empty');

  const abis = [...new Set(entries.map(entry => /^lib\/([^/]+)\/.+\.so$/u.exec(entry)?.[1]).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'en'));
  const architecture = env.CALIBRATION_ARCHITECTURE || 'universal';
  if (architecture === 'arm64-v8a' && (abis.length !== 1 || abis[0] !== architecture)) {
    throw new Error(`Unexpected ABI set for arm64 calibration: ${abis.join(', ')}`);
  }

  const certificates = run(apksigner, ['verify', '--verbose', '--print-certs-pem', apk]).toString();
  const debugCertificate = run(join(env.JAVA_HOME, 'bin', 'keytool'), [
    '-exportcert', '-keystore', 'android/app/debug.keystore', '-storepass', 'android', '-alias', 'androiddebugkey',
  ]);
  const signerSha256 = verifyDebugCertificate(certificates, debugCertificate);
  const apkHash = createHash('sha256');
  for await (const chunk of createReadStream(apk)) apkHash.update(chunk);

  const metadata = {
    schemaVersion: 1,
    repository: env.GITHUB_REPOSITORY,
    sourceSha: checkedOutSha,
    workflowEventSha: env.GITHUB_SHA,
    event: env.GITHUB_EVENT_NAME,
    runId: env.GITHUB_RUN_ID,
    runAttempt: env.GITHUB_RUN_ATTEMPT,
    apk: { name: basename(apk), bytes: statSync(apk).size, sha256: apkHash.digest('hex') },
    packageName,
    signerSha256,
    bundle: { entry: bundleEntry, bytes: bundle.length, sha256: createHash('sha256').update(bundle).digest('hex') },
    architecture,
    abis,
    androidBuildTools: basename(dirname(apksigner)),
  };
  const json = JSON.stringify(metadata, null, 2) + '\n';
  writeFileSync(join(dirname(apk), 'qa-apk-metadata.json'), json);
  process.stdout.write(json);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(...process.argv.slice(2));
}
