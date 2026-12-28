import { workerCapabilityRelationAclSql } from './capability-owner-acl';
import { workerRoutineAclSql } from './worker-routine-acl';
import { nonPublicWorkerAclSql } from './non-public-worker-acl';

/** Shared cleanup runtime predicate. Caller checks target/verified TLS on the
 * same checkout. Parameters are fixed expected role and bound database name.
 * No routine is invoked here. */
export function cleanupCapabilityMetadataSql(): string {
  return `SELECT session_user=$1 AND current_user=$1
      AND pg_catalog.current_database()=$2
      AND o.rolname='nexus_staging_cleanup_worker'
      AND o.rolcanlogin AND NOT (o.rolsuper OR o.rolcreaterole OR o.rolcreatedb OR o.rolbypassrls OR o.rolreplication OR o.rolinherit)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=o.oid OR roleid=o.oid)
      AND pg_catalog.has_schema_privilege(o.oid,'public','USAGE')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','extensions')
        AND (n.nspowner=o.oid OR pg_catalog.has_schema_privilege(o.oid,n.oid,'CREATE')))
      ${workerCapabilityRelationAclSql()}
      ${workerRoutineAclSql('cleanup')}
      ${nonPublicWorkerAclSql()}
      AS ok FROM pg_catalog.pg_roles o WHERE rolname=current_user`;
}
