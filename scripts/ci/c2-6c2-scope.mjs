// Diagnostic only. Anchor to the accepted integration tree, not the unrelated PR baseline.
import { readFileSync } from 'node:fs';
import { parseTree, inventory, validateInventory, summarize } from './sonar-scope-inventory.mjs';
const approvedAdditions = [
  "scripts/ci/sonar-lcov-preflight.mjs",
  "scripts/ci/sonar-lcov-preflight.test.mjs",
  "scripts/ci/sonar-scope-inventory.mjs",
  "scripts/ci/sonar-scope-inventory.test.mjs",
  "scripts/ci/sonar_source_audit.py",
  "scripts/ci/test_sonar_source_audit.py",
  "scripts/ci/sonar_type_context.py",
  "scripts/ci/test_sonar_type_context.py",
  ".github/workflows/c2-6c2-sonar-offline.yml",
  "scripts/ci/c2-6c2-scope.mjs",
  "docs/qa/NEXUS_C2_6_C2_SONAR_IMPORT_GATE.md"
];
const baseline = parseTree(readFileSync(process.argv[2]));
const actual = parseTree(readFileSync(0));
const expected = [...baseline, ...approvedAdditions.map(path => ({path,mode:'100644',type:'blob',sha:'0'.repeat(40)}))];
validateInventory(inventory(actual), inventory(expected));
const result = summarize(inventory(actual));
if (result.migrations !== 74) throw Error('Expected exactly 74 immutable migrations');
console.log(JSON.stringify({diagnosticOnly:true,acceptedBaseline:'29b226b0e7713668c1211508083af3019f6a4b3f',...result}));
