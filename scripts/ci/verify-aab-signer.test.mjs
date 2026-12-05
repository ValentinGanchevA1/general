import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const verifier = fileURLToPath(new URL('./VerifyAabSigner.java', import.meta.url));

test('real disposable JAR/AAB signer verification, no release credentials', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-aab-signer-'));
  const env = { ...process.env, FIXTURE_STORE_PASSWORD: randomBytes(32).toString('hex') };
  delete env.EXPECTED_UPLOAD_CERT_SHA256;
  const exec = (command, args) => execFileSync(command, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const check = (file, pin) => spawnSync('java', [verifier, join(dir, file)], {
    env: { ...env, EXPECTED_UPLOAD_CERT_SHA256: pin }, encoding: 'utf8',
  });
  const sign = (file, alias) => exec('jarsigner', ['-keystore', 'fixture.p12',
    '-storepass:env', 'FIXTURE_STORE_PASSWORD', file, alias]);
  try {
    for (const alias of ['first', 'second']) {
      exec('keytool', ['-genkeypair', '-alias', alias, '-keyalg', 'RSA', '-keysize', '2048',
        '-validity', '2', '-dname', 'CN=Disposable Fixture ' + alias, '-storetype', 'PKCS12',
        '-keystore', 'fixture.p12', '-storepass:env', 'FIXTURE_STORE_PASSWORD']);
    }
    const pin = createHash('sha256').update(exec('keytool', ['-exportcert', '-alias', 'first',
      '-keystore', 'fixture.p12', '-storepass:env', 'FIXTURE_STORE_PASSWORD'])).digest('hex');
    mkdirSync(join(dir, 'base', 'manifest'), { recursive: true });
    writeFileSync(join(dir, 'base', 'manifest', 'AndroidManifest.xml'), 'disposable manifest fixture');
    writeFileSync(join(dir, 'base', 'payload.bin'), 'payload');
    exec('jar', ['--create', '--file', 'unsigned.aab', 'base']);
    cpSync(join(dir, 'unsigned.aab'), join(dir, 'signed.aab'));
    sign('signed.aab', 'first');
    const accepted = check('signed.aab', pin);
    assert.equal(accepted.status, 0, accepted.stderr);
    for (const invalidPin of ['', 'bad', '0'.repeat(64), 'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c']) {
      assert.equal(check('signed.aab', invalidPin).status, 1);
    }
    assert.equal(check('unsigned.aab', pin).status, 1);
    cpSync(join(dir, 'signed.aab'), join(dir, 'multiple.aab'));
    sign('multiple.aab', 'second');
    assert.equal(check('multiple.aab', pin).status, 1);
    cpSync(join(dir, 'signed.aab'), join(dir, 'extra.aab'));
    writeFileSync(join(dir, 'extra.txt'), 'unsigned addition');
    exec('jar', ['--update', '--file', 'extra.aab', 'extra.txt']);
    assert.equal(check('extra.aab', pin).status, 1);
    cpSync(join(dir, 'signed.aab'), join(dir, 'tampered.aab'));
    writeFileSync(join(dir, 'base', 'payload.bin'), 'tampered payload');
    exec('jar', ['--update', '--file', 'tampered.aab', 'base/payload.bin']);
    assert.equal(check('tampered.aab', pin).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
