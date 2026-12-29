import { workerRoutineAclSql } from './worker-routine-acl';
import { capabilityOwnerRelationAclSql } from './capability-owner-acl';

describe('INF worker routine ACL SQL', () => {
  it('does not activate the held deletion capability or allow public routine execution', () => {
    const sql = workerRoutineAclSql('deletion');
    expect(sql).toContain('has_function_privilege');
    expect(sql).toContain('p.proowner=');
    expect(sql).not.toContain('delete_account_atomic');
    expect(sql).not.toContain('p.oid NOT IN');
  });

  it('retains the exact cleanup owner ACL and denies unintended routine execution', () => {
    const sql = workerRoutineAclSql('cleanup');
    for (const routine of ['claim_account_cleanup()', 'finish_account_cleanup(uuid,uuid,boolean)', 'reap_account_cleanup()']) {
      expect(sql).toContain("public." + routine);
    }
    expect(sql).toContain(capabilityOwnerRelationAclSql('cleanup'));
    expect(sql).toContain("o.rolname='nexus_account_cleanup_owner'");
    expect(sql).toContain("search_path=pg_catalog,pg_temp");
    expect(sql).toContain('p.prosecdef');
    expect(sql).toContain('EXECUTE WITH GRANT OPTION');
    expect(sql).toContain('a.grantee=0');
    expect(sql).toContain('m.member=o.oid OR m.roleid=o.oid');
    expect(sql).not.toContain('delete_account_atomic');
  });
});
