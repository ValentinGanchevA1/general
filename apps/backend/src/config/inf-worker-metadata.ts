import { workerDirectRelationAclSql } from './capability-owner-acl';
import { workerRoutineAclSql } from './worker-routine-acl';
import { nonPublicWorkerAclSql } from './non-public-worker-acl';

export type InfWorkerKind = 'deletion' | 'cleanup';
export type InfMetadataScope = 'managed-staging' | 'disposable-ci';

/**
 * Read-only metadata contract for the actual INF candidate, not the held C2
 * deletion capability. The original C2 workerMetadataSql remains unchanged.
 * All interpolated values come from fixed source constants, never input URLs
 * or environment values. This predicate alone is NOT an attestation, a remote
 * execution command, or evidence that a managed role has been provisioned.
 * The caller must separately authenticate TLS and pin the target; no routines
 * are executed here. Exact extension/system/database ACL and managed owner transition remain review gates.
 */
export function infWorkerMetadataSql(kind: InfWorkerKind, scope: InfMetadataScope): string {
  if (kind !== 'deletion' && kind !== 'cleanup') throw new Error('Unsupported worker metadata kind');
  if (scope !== 'managed-staging' && scope !== 'disposable-ci') throw new Error('Unsupported worker metadata scope');
  const role = kind === 'deletion' ? 'nexus_staging_deletion_worker' : 'nexus_staging_cleanup_worker';
  const database = scope === 'managed-staging' ? 'postgres' : 'nexa_qa_bootstrap';
  const extensionUsage = kind === 'deletion' ? "AND pg_catalog.has_schema_privilege(o.oid,'extensions','USAGE')" : '';
  const cleanupOwnerScope = kind === 'cleanup' ? `AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles o WHERE o.rolname='nexus_account_cleanup_owner'
      ${nonPublicWorkerAclSql()}
  )` : '';
  return `SELECT pg_catalog.current_database()='${database}'
    AND session_user='${role}' AND current_user='${role}'
    AND pg_catalog.current_setting('transaction_read_only')='on'
    AND pg_catalog.current_setting('transaction_isolation')='repeatable read'
    AND COALESCE((SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_catalog.pg_backend_pid()),false)
    AND o.rolcanlogin AND NOT (o.rolsuper OR o.rolcreaterole OR o.rolcreatedb OR o.rolbypassrls OR o.rolreplication OR o.rolinherit)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=o.oid OR m.roleid=o.oid)
    AND pg_catalog.has_schema_privilege(o.oid,'public','USAGE')
    ${extensionUsage}
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','extensions')
      AND pg_catalog.has_schema_privilege(o.oid,n.oid,'CREATE'))
    ${workerDirectRelationAclSql(kind)}
    ${workerRoutineAclSql(kind)}
    ${nonPublicWorkerAclSql()}
    ${cleanupOwnerScope}
    AS ok FROM pg_catalog.pg_roles o WHERE o.rolname=current_user`;
}
