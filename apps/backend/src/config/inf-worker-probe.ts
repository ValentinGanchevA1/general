import type { ProbeDependencies } from './staging-runtime-attestation';
import { infWorkerMetadataSql, type InfWorkerKind, type InfMetadataScope } from './inf-worker-metadata';
import { capabilityWorkerReadonlyMetadataSql } from './capability-worker-readonly-metadata';

type DatabaseProbe = ReturnType<ProbeDependencies['database']>;
const BEGIN = 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';

async function deadline<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('INF worker probe deadline exceeded')), 5000);
    })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

export function infWorkerEvidence() {
  return { clientTlsVerified: false, metadataVerified: false, rollbackCompleted: false, connectionClosed: false };
}

/** Explicit INF metadata protocol; the injected driver owns one connection.
 * A passed metadata row alone is insufficient: authenticated TLS, rollback
 * and closure must also be verified. No routine execution or remote CLI.
 */
export async function inspectInfWorker(client: DatabaseProbe, kind: InfWorkerKind,
  scope: InfMetadataScope, result: ReturnType<typeof infWorkerEvidence>): Promise<void> {
  await inspectWorkerSql(client, () => infWorkerMetadataSql(kind, scope), result);
}

/** Candidate protocol is explicitly disposable-only; legacy managed INF keeps its original contract. */
export async function inspectDisposableCapabilityWorker(client: DatabaseProbe, kind: InfWorkerKind,
  result: ReturnType<typeof infWorkerEvidence>): Promise<void> {
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.NEXUS_MIG_A05_STAGING_CANDIDATE!=='1'||
    process.env.NEXUS_DISPOSABLE_WORKER_POOL_REHEARSAL!=='1')throw new Error('Disposable capability probe unavailable');
  await inspectWorkerSql(client, () => capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci'), result);
}

async function inspectWorkerSql(client: DatabaseProbe, metadata: () => string,
  result: ReturnType<typeof infWorkerEvidence>): Promise<void> {
  let began = false;
  try {
    await deadline(() => client.connect());
    result.clientTlsVerified = client.verifiedTls() === true;
    if (!result.clientTlsVerified) return;
    await deadline(() => client.query(BEGIN));
    began = true;
    const { rows } = await deadline(() => client.query(metadata()));
    result.metadataVerified = rows.length === 1 && rows[0]?.ok === true;
  } catch {
    // All driver failures are redacted; no raw endpoint or credential evidence.
  } finally {
    if (began) {
      try { await deadline(() => client.query('ROLLBACK')); result.rollbackCompleted = true; }
      catch { /* remain blocked */ }
    }
    try { await deadline(() => client.end()); result.connectionClosed = true; }
    catch { /* remain blocked */ }
  }
}
