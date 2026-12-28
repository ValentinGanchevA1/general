import { capabilityOwnerRelationAclSql, workerCapabilityRelationAclSql } from './capability-owner-acl';
import { nonPublicWorkerAclSql } from './non-public-worker-acl';

/**
 * MIG-A05 candidate catalogue contract; not yet wired to managed runtime.
 * The caller separately pins the database and verifies TLS/configuration on the
 * same connection. No dynamic inputs, writes or capability invocation here.
 */
export function deletionCapabilityMetadataSql(): string {
  return `SELECT session_user='nexus_staging_deletion_worker'
    AND current_user='nexus_staging_deletion_worker'
    AND o.rolcanlogin AND NOT (o.rolinherit OR o.rolsuper OR o.rolcreatedb OR o.rolcreaterole OR o.rolbypassrls OR o.rolreplication)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=o.oid OR m.roleid=o.oid)
    AND pg_catalog.has_schema_privilege(o.oid,'public','USAGE')
    ${workerCapabilityRelationAclSql()}
    ${nonPublicWorkerAclSql()}
    -- No schema injection in either namespace in the fixed C2 search path.
    -- Only superusers and the current database owner (including its intrinsic
    -- pg_database_owner role) are trusted here; other creators block acceptance.
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_namespace n CROSS JOIN pg_catalog.pg_roles r
      WHERE n.nspname IN ('public','extensions')
        AND NOT r.rolsuper AND r.rolname <> 'pg_database_owner'
        AND r.oid <> (SELECT datdba FROM pg_catalog.pg_database WHERE datname=current_database())
        AND pg_catalog.has_schema_privilege(r.oid,n.oid,'CREATE')
    )
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_namespace n
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(n.nspacl,pg_catalog.acldefault('n',n.nspowner))) a
      WHERE n.nspname IN ('public','extensions') AND a.grantee=0 AND a.privilege_type='CREATE'
    )
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.oid IS DISTINCT FROM pg_catalog.to_regprocedure('public.delete_account_atomic(uuid,text,integer)')
        AND (p.proowner=o.oid OR pg_catalog.has_function_privilege(o.oid,p.oid,'EXECUTE'))
    )
    AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles o ON o.oid=p.proowner
      WHERE p.oid=pg_catalog.to_regprocedure('public.delete_account_atomic(uuid,text,integer)')
        AND p.prokind='f' AND p.prosecdef AND p.prorettype='pg_catalog.text'::pg_catalog.regtype AND NOT p.proretset
        AND o.rolname='nexus_account_deletion_owner'
        AND NOT (o.rolcanlogin OR o.rolinherit OR o.rolsuper OR o.rolcreatedb OR o.rolcreaterole OR o.rolbypassrls OR o.rolreplication)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=o.oid OR m.roleid=o.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','extensions')
          AND (n.nspowner=o.oid OR pg_catalog.has_schema_privilege(o.oid,n.oid,'CREATE')))
        AND pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')
        AND NOT pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE WITH GRANT OPTION')
        AND NOT pg_catalog.pg_has_role(current_user,p.proowner,'MEMBER')
        AND pg_catalog.cardinality(p.proconfig)=1
        AND EXISTS (SELECT 1 FROM pg_catalog.unnest(p.proconfig) AS setting(value)
          WHERE replace(setting.value,' ','')='search_path=pg_catalog,public,extensions,pg_temp')
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          WHERE a.grantee=0 OR (a.grantee<>p.proowner AND a.grantee<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)))
        ${capabilityOwnerRelationAclSql('deletion')}
        ${nonPublicWorkerAclSql()}
    ) AS ok FROM pg_catalog.pg_roles o WHERE o.rolname=current_user`;
}
