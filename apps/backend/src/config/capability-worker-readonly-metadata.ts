import { deletionCapabilityMetadataSql } from './deletion-capability-metadata';
import { cleanupCapabilityMetadataSql } from './cleanup-capability-metadata';
import type { InfMetadataScope, InfWorkerKind } from './inf-worker-metadata';

/** Candidate read-only attestation reuses the actual runtime predicates.
 * All interpolated values are closed source constants. The caller must
 * separately authenticate the TLS client, pin the target and roll back.
 * No connection, routine invocation, or authorization is performed here. */
export function capabilityWorkerReadonlyMetadataSql(kind: InfWorkerKind, scope: InfMetadataScope): string {
  if (kind !== 'deletion' && kind !== 'cleanup') throw new Error('Unsupported capability worker kind');
  if (scope !== 'managed-staging' && scope !== 'disposable-ci') throw new Error('Unsupported capability metadata scope');
  const database = scope === 'managed-staging' ? 'postgres' : 'nexa_qa_bootstrap';
  const runtime = kind === 'deletion' ? deletionCapabilityMetadataSql() :
    cleanupCapabilityMetadataSql().replaceAll('$1', "'nexus_staging_cleanup_worker'").replaceAll('$2', "'" + database + "'");
  return `SELECT pg_catalog.current_database()='${database}'
    AND pg_catalog.current_setting('transaction_read_only')='on'
    AND pg_catalog.current_setting('transaction_isolation')='repeatable read'
    AND COALESCE((SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_catalog.pg_backend_pid()),false)
    AND COALESCE((SELECT ok FROM (${runtime}) AS runtime_contract),false) AS ok`;
}
