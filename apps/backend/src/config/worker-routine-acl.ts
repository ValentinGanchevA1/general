import { capabilityOwnerRelationAclSql } from './capability-owner-acl';
import { nonPublicWorkerAclSql } from './non-public-worker-acl';

type WorkerKind = 'deletion' | 'cleanup';
const cleanupRoutines = [
  'claim_account_cleanup()', 'finish_account_cleanup(uuid,uuid,boolean)', 'reap_account_cleanup()',
] as const;

/** Candidate INF runtime contract. The deletion capability migration is held:
 * the direct deletion login must not execute public routines. Cleanup uses only
 * its three migrated functions, under the separate restricted C2 owner contract.
 * All names are fixed source constants; no environment or user input in SQL.
 */
export function workerRoutineAclSql(kind: WorkerKind): string {
  const expected = cleanupRoutines.map(name => "pg_catalog.to_regprocedure('public." + name + "')").join(', ');
  const unrelated = kind === 'cleanup' ? `AND p.oid NOT IN (${expected})` : '';
  const noOther = `AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prokind IN ('f','p','a','w')
      AND (p.proowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)
        OR pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE'))
      ${unrelated}
  )`;
  if (kind === 'deletion') return noOther;
  return `${noOther}
    AND (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles o ON o.oid=p.proowner
      WHERE p.oid IN (${expected}) AND p.prokind='f' AND p.prosecdef
      AND o.rolname='nexus_account_cleanup_owner'
      AND NOT (o.rolcanlogin OR o.rolinherit OR o.rolsuper OR o.rolcreatedb OR o.rolcreaterole OR o.rolbypassrls OR o.rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=o.oid OR m.roleid=o.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','extensions')
        AND pg_catalog.has_schema_privilege(o.oid,n.oid,'CREATE'))
      AND pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')
      AND NOT pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE WITH GRANT OPTION')
      AND NOT pg_catalog.pg_has_role(current_user,p.proowner,'MEMBER')
      AND pg_catalog.cardinality(p.proconfig)=1
      AND EXISTS (SELECT 1 FROM pg_catalog.unnest(p.proconfig) AS setting(value)
        WHERE replace(setting.value,' ','')='search_path=pg_catalog,pg_temp')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee=0 OR (a.grantee<>p.proowner AND a.grantee<>
          (SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)))
      ${capabilityOwnerRelationAclSql('cleanup')}
      ${nonPublicWorkerAclSql()})=${cleanupRoutines.length}`;
}
