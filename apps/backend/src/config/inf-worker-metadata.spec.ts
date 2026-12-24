import { workerDirectRelationAclSql } from './capability-owner-acl';
import { infWorkerMetadataSql, type InfMetadataScope, type InfWorkerKind } from './inf-worker-metadata';
import { workerMetadataSql } from './staging-runtime-attestation-workers';
import { workerRoutineAclSql } from './worker-routine-acl';
import { nonPublicWorkerAclSql } from './non-public-worker-acl';

describe('explicit INF worker read-only metadata contract', () => {
  it.each(['deletion', 'cleanup'] as const)('uses the exact runtime ACL contracts for %s', kind => {
    const sql = infWorkerMetadataSql(kind, 'managed-staging');
    expect(sql).toContain("current_database()='postgres'");
    expect(sql).toContain("current_setting('transaction_read_only')='on'");
    expect(sql).toContain("current_setting('transaction_isolation')='repeatable read'");
    expect(sql).toContain('pg_catalog.pg_stat_ssl');
    expect(sql).toContain(workerDirectRelationAclSql(kind));
    expect(sql).toContain(workerRoutineAclSql(kind));
    expect(sql).not.toContain('delete_account_atomic');
    expect(sql).toContain("session_user='nexus_staging_" + kind + "_worker'");
  });

  it('limits non-public exceptions to actual membership in approved extensions', () => {
    const sql = nonPublicWorkerAclSql();
    expect(sql).toContain("d.deptype='e'");
    expect(sql).toContain("n.nspname='extensions' AND e.extnamespace=n.oid");
    expect(sql).toContain("e.extname IN ('postgis','pgcrypto','citext')");
    expect(sql).toContain("n.nspowner=o.oid OR pg_catalog.has_schema_privilege(o.oid,n.oid,'CREATE')");
    expect(sql).toContain('c.relowner=o.oid OR');
    expect(sql).toContain('p.proowner=o.oid OR');
    expect(sql).toContain('has_any_column_privilege');
    expect(sql).toContain('has_sequence_privilege');
    expect(sql).toContain('has_function_privilege');
  });

  it('includes scoped non-public checks for both logins and separately for the cleanup owner', () => {
    const sql = nonPublicWorkerAclSql();
    expect(infWorkerMetadataSql('deletion', 'disposable-ci').split(sql)).toHaveLength(2);
    expect(infWorkerMetadataSql('cleanup', 'disposable-ci').split(sql)).toHaveLength(3);
    // Owner check is embedded in the exact shared routine predicate, not a second duplicate subquery.
    const cleanupRoutine = workerRoutineAclSql('cleanup');
    expect(cleanupRoutine).toContain("JOIN pg_catalog.pg_roles o ON o.oid=p.proowner");
    expect(cleanupRoutine).toContain("o.rolname='nexus_account_cleanup_owner'");
    expect(cleanupRoutine).toContain(sql);
    expect(infWorkerMetadataSql('cleanup', 'managed-staging')).toContain(cleanupRoutine);
    expect(workerMetadataSql('nexus_staging_cleanup_worker')).not.toContain(sql);
  });

  it('distinguishes disposable scope from managed staging and retains the original held C2 predicate', () => {
    expect(infWorkerMetadataSql('deletion', 'disposable-ci')).toContain("current_database()='nexa_qa_bootstrap'");
    expect(workerMetadataSql('nexus_staging_deletion_worker')).toContain('delete_account_atomic(uuid,text,integer)');
    expect(workerMetadataSql('nexus_staging_deletion_worker')).toContain("o.rolname='nexus_account_deletion_owner'");
  });

  it('rejects invalid kind and scope even if type checks were bypassed', () => {
    expect(() => infWorkerMetadataSql('invalid' as InfWorkerKind, 'managed-staging')).toThrow('Unsupported worker metadata kind');
    expect(() => infWorkerMetadataSql('cleanup', 'invalid' as InfMetadataScope)).toThrow('Unsupported worker metadata scope');
  });
});
