import { checkServerIdentity, TLSSocket, type PeerCertificate } from 'node:tls';
import type { QueryRunner } from 'typeorm';
import { resolvePostgresConnection } from '../../config/postgres-ssl';

type WorkerTlsConfiguration = Readonly<{
  raw: string;
  strict: boolean;
  nodeEnv: string | undefined;
  ca: string | undefined;
  tlsOverride: string | undefined;
}>;

function unavailable(): Error {
  return new Error('Restricted worker TLS unavailable');
}

function hostnameOf(raw: string): string {
  return new URL(raw).hostname.replace(/^\[|\]$/g, '');
}

/** Plaintext is limited to explicit non-production loopback development/QA.
 * Do not let pg's URI parsing, process TLS override or an IP literal bypass
 * endpoint authentication. Preserve the common resolver's explicit CA policy.
 */
export function resolveWorkerPostgresConnection(configuration: WorkerTlsConfiguration) {
  try {
    if (configuration.tlsOverride === '0') throw unavailable();
    const host = hostnameOf(configuration.raw);
    const loopback = ['localhost', '127.0.0.1', '::1'].includes(host);
    const settings = resolvePostgresConnection(configuration.raw, {
      NODE_ENV: configuration.strict || !loopback ? 'production' : configuration.nodeEnv,
      DATABASE_SSL_CA_PEM: configuration.ca,
    });
    if (!settings.ssl) return settings;
    const mode = new URL(configuration.raw).searchParams.get('sslmode')?.toLowerCase();
    if (mode && ['disable', 'allow', 'prefer'].includes(mode)) throw unavailable();
    return {
      ...settings,
      ssl: {
        ...settings.ssl,
        checkServerIdentity: (_name: string, certificate: PeerCertificate) =>
          checkServerIdentity(host, certificate),
      },
    };
  } catch {
    throw unavailable();
  }
}

function streamOf(client: unknown): unknown {
  if (!client || typeof client !== 'object' || !('connection' in client)) return undefined;
  const connection = client.connection;
  if (!connection || typeof connection !== 'object' || !('stream' in connection)) return undefined;
  return connection.stream;
}

/** QueryRunner.connect() returns its cached pg client after the first checkout.
 * Verify the actual client TLS socket and that backend's pg_stat_ssl row.
 * This intentionally fails closed if a pooler cannot attest the server leg.
 * No SQL from a different DataSource, no raw driver errors or credentials.
 */
export async function assertWorkerSessionTls(runner: QueryRunner, configuration: WorkerTlsConfiguration): Promise<void> {
  try {
    const settings = resolveWorkerPostgresConnection(configuration);
    if (!settings.ssl) return;
    const client: unknown = await runner.connect();
    const stream = streamOf(client);
    if (!(stream instanceof TLSSocket) || stream.encrypted !== true || stream.authorized !== true ||
        checkServerIdentity(hostnameOf(configuration.raw), stream.getPeerCertificate())) throw unavailable();
    const rows = await runner.query(
      'SELECT COALESCE((SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_catalog.pg_backend_pid()),false) AS tls',
    ) as Array<{ tls: boolean }>;
    if (rows.length !== 1 || rows[0]?.tls !== true) throw unavailable();
  } catch {
    throw unavailable();
  }
}
