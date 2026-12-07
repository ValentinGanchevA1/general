'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const contract=require('./qa-canonical-role-contract.json');
const baseline=require('./qa-gate-2-3c-manifest.json');
const {runStaticCases}=require('./qa-canonical-role-contract.cjs');
test('B3 static positive and mutation cases (not PostgreSQL acceptance)',()=>assert.equal(runStaticCases(contract,baseline.migrations).length,15));
