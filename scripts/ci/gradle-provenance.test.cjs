'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { verify } = require('./gradle-provenance.cjs');
const root = path.resolve(__dirname, '../../apps/mobile/android/gradle/wrapper');
const properties = fs.readFileSync(path.join(root, 'gradle-wrapper.properties'), 'utf8');
const jar = fs.readFileSync(path.join(root, 'gradle-wrapper.jar'));

test('missing and duplicate distribution pins fail closed', () => {
  assert.throws(() => verify(properties.replace(/^distributionSha256Sum=.*$/m, ''), jar), /pin missing/);
  assert.throws(() => verify(properties + '\ndistributionSha256Sum=invalid', jar), /pin missing/);
});
test('unapproved distribution and corrupt wrapper fail closed', () => {
  assert.throws(() => verify(properties.replace('gradle-8.13-bin.zip', 'gradle-8.14-bin.zip'), jar), /distribution URL/);
  assert.throws(() => verify(properties, Buffer.from('tampered')), /wrapper JAR/);
});
test('committed wrapper matches official checksums', () => {
  assert.doesNotThrow(() => verify(properties, jar));
});
