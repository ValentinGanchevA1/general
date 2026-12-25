import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyQaPermissions } from './verify-qa-apk.mjs';

const valid = "package: com.g88.qa\nuses-permission: name='android.permission.INTERNET'\nuses-permission: name='android.permission.READ_EXTERNAL_STORAGE'\n";

test('allows expected QA permissions and legacy read permission', () => {
  assert.doesNotThrow(() => verifyQaPermissions(valid));
});

for (const name of ['WRITE_EXTERNAL_STORAGE', 'READ_MEDIA_IMAGES', 'READ_MEDIA_VIDEO']) {
  test(`rejects ${name} in the packaged APK`, () => {
    assert.throws(() => verifyQaPermissions(valid + `uses-permission: name='android.permission.${name}'\n`), /Forbidden packaged QA permission/u);
  });
}

test('rejects forbidden permission via sdk-specific declaration', () => {
  assert.throws(() => verifyQaPermissions(valid + "uses-permission-sdk-23: name='android.permission.WRITE_EXTERNAL_STORAGE'\n"), /Forbidden packaged QA permission/u);
});

test('rejects incorrect or duplicated package identity', () => {
  assert.throws(() => verifyQaPermissions(valid.replace('com.g88.qa', 'com.g88')), /isolated QA package/u);
  assert.throws(() => verifyQaPermissions(valid + 'package: com.g88.qa\n'), /isolated QA package/u);
});

test('rejects incomplete or unrecognized output', () => {
  assert.throws(() => verifyQaPermissions(''), /isolated QA package/u);
  assert.throws(() => verifyQaPermissions('package: com.g88.qa\n'), /Expected INTERNET/u);
  assert.throws(() => verifyQaPermissions(valid + 'uses-permission: invalid\n'), /Unrecognized aapt permission output/u);
});
