import { resolvePostgresConnection } from './postgres-ssl';
import { reviewInfWorkerConfiguration } from './staging-runtime-attestation-workers';
import { reviewStagingRuntimeConfiguration } from './staging-runtime-attestation';

type Environment = Readonly<Record<string, string | undefined>>;

/** Offline configuration review only. No driver factories, sockets, remote
 * commands, environment-file loading or authorization path are present.
 * A configuration review cannot satisfy managed TLS/ACL or release gates.
 */
export function reviewManagedInfAttestation(args: readonly string[], env: Environment) {
  const invocationApproved = args.length === 1 && args[0] === '--review-inf-staging-only' &&
    !env.CI && !env.GITHUB_ACTIONS;
  // Do not process operator values for unsupported or CI invocations.
  const source = invocationApproved ? env : {};
  const runtime = reviewStagingRuntimeConfiguration(source);
  const workers = reviewInfWorkerConfiguration(source);
  let databaseTlsPolicyVerified = false;
  if (invocationApproved && Object.values(runtime).every(Boolean) && Object.values(workers).every(Boolean)) {
    try {
      const urls = [source.DATABASE_URL, source.ACCOUNT_DELETION_DATABASE_URL, source.ACCOUNT_CLEANUP_DATABASE_URL];
      databaseTlsPolicyVerified = urls.every(raw => {
        if (!raw) return false;
        const settings = resolvePostgresConnection(raw, {
          NODE_ENV: 'production', DATABASE_SSL_CA_PEM: source.DATABASE_SSL_CA_PEM,
        });
        return settings.ssl?.rejectUnauthorized === true;
      });
    } catch { /* no raw errors, URLs, credentials or certificate contents */ }
  }
  return {
    schemaVersion: 1,
    mode: 'OFFLINE_CONFIGURATION_REVIEW' as const,
    contract: 'INF_DIRECT_TRANSACTION_V1' as const,
    invocationApproved,
    runtime,
    workers,
    databaseTlsPolicyVerified,
    configurationReviewPassed: invocationApproved && databaseTlsPolicyVerified &&
      Object.values(runtime).every(Boolean) && Object.values(workers).every(Boolean),
    networkAuthorized: false,
    managedAttestationPerformed: false,
    releaseAuthorized: false,
    disposition: 'BLOCKED_PENDING_ATTESTATION' as const,
  };
}
