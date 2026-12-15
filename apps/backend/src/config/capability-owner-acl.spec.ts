import { capabilityOwnerRelationAclSql, workerDirectRelationAclSql } from './capability-owner-acl';
import { workerMetadataSql } from './staging-runtime-attestation-workers';

// Static regression checks only: these do not substitute for PostgreSQL execution.
describe('capability owner ACL SQL generation', () => {
  it.each([['deletion', 25], ['cleanup', 13]] as const)('emits the %s contract with %i unique entries', (kind, count) => {
    const sql = capabilityOwnerRelationAclSql(kind);
    const values = /WITH expected\(rel, col, op\) AS \(VALUES (.*?)\),\s*relations AS \(/s.exec(sql)?.[1];
    expect(values).toBeDefined();
    const entries = values?.match(/\('[^']*','[^']*','[^']*'\)/g) ?? [];
    expect(entries).toHaveLength(count);
    expect(new Set(entries).size).toBe(count);
  });

  it.each(['deletion', 'cleanup'] as const)('checks both directions of %s ACL equality', kind => {
    const sql = capabilityOwnerRelationAclSql(kind);
    expect(sql).toContain('SELECT * FROM expected EXCEPT SELECT * FROM actual');
    expect(sql).toContain('SELECT * FROM actual EXCEPT SELECT * FROM expected');
    expect(sql).toContain('has_table_privilege');
    expect(sql).toContain('has_column_privilege');
    expect(sql).toContain('WITH GRANT OPTION');
    expect(sql).toContain('has_sequence_privilege');
    expect(sql).toContain('c.relowner=o.oid');
  });

  it('uses the exact INF deletion grants for the direct worker without changing the owner predicate', () => {
    expect(workerDirectRelationAclSql('deletion')).toBe(capabilityOwnerRelationAclSql('deletion'));
  });

  it('requires an empty direct relation ACL for the cleanup login, not its routine owner', () => {
    const sql = workerDirectRelationAclSql('cleanup');
    expect(sql).toContain('SELECT NULL::text, NULL::text, NULL::text WHERE false');
    expect(sql).toContain('SELECT * FROM actual EXCEPT SELECT * FROM expected');
    expect(sql).toContain('WITH GRANT OPTION');
    expect(sql).toContain('has_sequence_privilege');
    expect(sql).not.toContain("('users','id','SELECT')");
  });

  it('keeps owner contracts distinct', () => {
    expect(capabilityOwnerRelationAclSql('deletion')).toContain("('users','','DELETE')");
    expect(capabilityOwnerRelationAclSql('cleanup')).not.toContain("('users','','DELETE')");
    expect(capabilityOwnerRelationAclSql('cleanup')).toContain("('account_cleanup_outbox','completed_at','UPDATE')");
  });

  it.each([
    ['nexus_staging_deletion_worker', 'nexus_account_deletion_owner', 'deletion'],
    ['nexus_staging_cleanup_worker', 'nexus_account_cleanup_owner', 'cleanup'],
  ] as const)('embeds the named owner and ACL contract for %s', (role, owner, kind) => {
    const sql = workerMetadataSql(role);
    expect(sql).toContain("o.rolname='" + owner + "'");
    expect(sql).toContain('o.rolinherit');
    expect(sql).toContain('m.member=o.oid OR m.roleid=o.oid');
    expect(sql).toContain(capabilityOwnerRelationAclSql(kind));
  });
});
