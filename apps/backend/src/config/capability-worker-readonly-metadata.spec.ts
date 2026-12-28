import { capabilityWorkerReadonlyMetadataSql } from './capability-worker-readonly-metadata';
import { deletionCapabilityMetadataSql } from './deletion-capability-metadata';
import { cleanupCapabilityMetadataSql } from './cleanup-capability-metadata';
import type { InfMetadataScope, InfWorkerKind } from './inf-worker-metadata';

describe('capability read-only metadata contract', () => {
  it.each(['managed-staging','disposable-ci'] as const)('shares runtime contracts in %s', scope => {
    const database = scope === 'managed-staging' ? 'postgres' : 'nexa_qa_bootstrap';
    const deletion = capabilityWorkerReadonlyMetadataSql('deletion',scope);
    const cleanup = capabilityWorkerReadonlyMetadataSql('cleanup',scope);
    for(const sql of [deletion,cleanup]){
      expect(sql).toContain("current_database()='"+database+"'");
      expect(sql).toContain("current_setting('transaction_read_only')='on'");
      expect(sql).toContain("current_setting('transaction_isolation')='repeatable read'");
      expect(sql).toContain('pg_catalog.pg_stat_ssl');
    }
    expect(deletion).toContain(deletionCapabilityMetadataSql());
    expect(cleanup).toContain(cleanupCapabilityMetadataSql().replaceAll('$1', "'nexus_staging_cleanup_worker'").replaceAll('$2', "'"+database+"'"));
    expect(cleanup).not.toContain('$1');
    expect(cleanup).not.toContain('$2');
  });
  it('rejects invalid scope/kind without constructing SQL',()=>{
    expect(()=>capabilityWorkerReadonlyMetadataSql('invalid' as InfWorkerKind,'managed-staging')).toThrow();
    expect(()=>capabilityWorkerReadonlyMetadataSql('deletion','invalid' as InfMetadataScope)).toThrow();
  });
});
