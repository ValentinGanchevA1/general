'use strict';

// Exercise the actual installed native module from the backend workspace.
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const { randomBytes } = require('node:crypto');

async function main() {
  const password = randomBytes(32).toString('hex');
  const wrongPassword = randomBytes(32).toString('hex');
  assert.notEqual(password, wrongPassword);
  const hash = await bcrypt.hash(password, 4);
  assert.notEqual(hash, password);
  assert.equal(await bcrypt.compare(password, hash), true);
  assert.equal(await bcrypt.compare(wrongPassword, hash), false);
  assert.equal(bcrypt.getRounds(hash), 4);
  process.stdout.write('bcrypt native hash/compare smoke: PASS\n');
}

main().catch(() => {
  process.stderr.write('bcrypt native runtime smoke failed\n');
  process.exitCode = 1;
});
