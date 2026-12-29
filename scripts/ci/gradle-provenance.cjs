'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DISTRIBUTION = '20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78';
const WRAPPER = '81a82aaea5abcc8ff68b3dfcb58b3c3c429378efd98e7433460610fecd7ae45f';

function verify(properties, jarBytes) {
  const values = properties.split(/\r?\n/).filter(line => line.startsWith('distributionSha256Sum='));
  if (values.length !== 1 || values[0] !== 'distributionSha256Sum=' + DISTRIBUTION) {
    throw new Error('Gradle 8.13 distribution SHA-256 pin missing or invalid');
  }
  const urls = properties.split(/\r?\n/).filter(line => line.startsWith('distributionUrl='));
  if (urls.length !== 1 || urls[0] !== String.raw`distributionUrl=https\://services.gradle.org/distributions/gradle-8.13-bin.zip`) {
    throw new Error('Unexpected Gradle distribution URL');
  }
  if (crypto.createHash('sha256').update(jarBytes).digest('hex') !== WRAPPER) {
    throw new Error('Gradle wrapper JAR does not match the official 8.13 checksum; review required');
  }
}
if (require.main === module) {
  const root = path.resolve(__dirname, '../../apps/mobile/android/gradle/wrapper');
  verify(fs.readFileSync(path.join(root, 'gradle-wrapper.properties'), 'utf8'), fs.readFileSync(path.join(root, 'gradle-wrapper.jar')));
  console.log('Official Gradle 8.13 distribution and wrapper JAR pins verified');
}
module.exports = { verify };
