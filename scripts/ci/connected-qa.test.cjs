'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateConnectedQa } = require('./connected-qa.cjs');

const fixture = {
  QA_VERSION: '2796',
  API_HOST: 'qa.example.test',
  APPROVED_HOST: 'qa.example.test',
  GOOGLE_WEB_CLIENT_ID_QA: 'fixture.apps.googleusercontent.com',
};

test('accepts a matching QA configuration', () => validateConnectedQa(fixture));
for (const version of ['', '45', '2795', '02796', '2796.5', '2100000001']) {
  test('rejects invalid version ' + JSON.stringify(version), () => {
    assert.throws(() => validateConnectedQa({ ...fixture, QA_VERSION: version }), /versionCode/);
  });
}
for (const host of ['g88-api.onrender.com', 'api.g88.app', 'android-ci.invalid', '127.0.0.1', 'https://qa.example.test']) {
  test('rejects unsuitable host ' + host, () => {
    assert.throws(() => validateConnectedQa({ ...fixture, APPROVED_HOST: host, API_HOST: host }), /hostname/);
  });
}
test('requires a matching approval', () => {
  for (const host of ['', 'other.example.test']) {
    assert.throws(() => validateConnectedQa({ ...fixture, APPROVED_HOST: host }), /hostname/);
  }
});
test('requires a QA Web client ID', () => {
  for (const id of ['', 'fixture', ' fixture.apps.googleusercontent.com']) {
    assert.throws(() => validateConnectedQa({ ...fixture, GOOGLE_WEB_CLIENT_ID_QA: id }), /client ID/);
  }
});
