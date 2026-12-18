import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TLSSocket, checkServerIdentity } from 'node:tls';
import { createDisposableInfDatabaseProbe } from './inf-worker-disposable-pg-probe';
import { infWorkerMetadataSql } from './inf-worker-metadata';

const mockClientFactory = jest.fn();
jest.mock('node:module', () => ({
  ...jest.requireActual('node:module'),
  createRequire: () => (moduleName: string) => {
    if (moduleName !== 'pg') throw new Error('Unexpected dependency');
    return { Client: mockClientFactory };
  },
}));
jest.mock('node:tls', () => ({
  TLSSocket: class {},
  checkServerIdentity: jest.fn(),
}));

const unavailable = 'Disposable INF database probe unavailable';
const begin = 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';
const role = 'nexus_staging_deletion_worker';
const url = `postgresql://${role}:fixture@127.0.0.1:5432/nexa_qa_bootstrap`;
const settings = { url, ssl: { rejectUnauthorized: true as const, ca: '-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----' } };
const identity = { pid: 321, db: true, login: role, effective: role, read_only: true, tls: true };

function clientFixture() {
  const stream = Object.assign(Object.create(TLSSocket.prototype), {
    encrypted: true, authorized: true, destroyed: false, getPeerCertificate: jest.fn(() => ({})),
    destroy: jest.fn(function (this: {destroyed: boolean}) { this.destroyed = true; }),
  });
  const client = {
    connect: jest.fn(async () => {}),
    query: jest.fn(async (_sql: string): Promise<{rows: Record<string, unknown>[]}> => ({ rows: [{ pid: identity.pid }] })),
    end: jest.fn(async () => {}),
    on: jest.fn((_event: string, _listener: (error: unknown) => void) => {}),
    connection: { stream },
  };
  client.query.mockResolvedValueOnce({ rows: [identity] });
  mockClientFactory.mockReturnValue(client);
  return { client, stream, probe: createDisposableInfDatabaseProbe(settings, 'deletion') };
}

describe('disposable worker database adapter with a mocked driver and socket', () => {
  beforeEach(() => {
    const env = {
      ...process.env, CI: 'true', GITHUB_ACTIONS: 'true', NODE_ENV: 'test',
      NODE_TLS_REJECT_UNAUTHORIZED: '1', NEXUS_DISPOSABLE_WORKER_POOL_REHEARSAL: '1',
      ACCOUNT_DELETION_DATABASE_URL: url,
    };
    jest.replaceProperty(process, 'env', env);
    jest.clearAllMocks();
    jest.mocked(checkServerIdentity).mockReturnValue(undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['CI', 'false'], ['GITHUB_ACTIONS', 'false'], ['NODE_ENV', 'development'],
    ['NEXUS_DISPOSABLE_WORKER_POOL_REHEARSAL', '0'], ['NODE_TLS_REJECT_UNAUTHORIZED', '0'],
    ['ACCOUNT_DELETION_DATABASE_URL', 'malformed'],
    ['ACCOUNT_DELETION_DATABASE_URL', url.replace('127.0.0.1', 'fixture.invalid')],
    ['ACCOUNT_DELETION_DATABASE_URL', url + '?sslmode=require'],
    ['ACCOUNT_DELETION_DATABASE_URL', url + '#fragment'],
    ['ACCOUNT_DELETION_DATABASE_URL', url.replace(':fixture@', ':different@')],
  ])('rejects invalid %s before creating pg client', (key, value) => {
    process.env[key] = value;
    expect(() => createDisposableInfDatabaseProbe(settings, 'deletion')).toThrow(unavailable);
    expect(mockClientFactory).not.toHaveBeenCalled();
  });

  it('rejects explicit TLS verification opt-out before creating the driver', () => {
    // Model an invalid external setting as data, not a driver configuration.
    const fixture: unknown = JSON.parse(readFileSync(
      join(__dirname, '__fixtures__', 'invalid-disposable-pg-tls.json'), 'utf8',
    ));
    expect(fixture).toHaveProperty('rejectUnauthorized', false);
    const target = { url: settings.url, ssl: { ...(fixture as object), ca: settings.ssl.ca } };
    expect(() => createDisposableInfDatabaseProbe(target as typeof settings, 'deletion')).toThrow(unavailable);
    expect(mockClientFactory).not.toHaveBeenCalled();
  });

  it.each([
    { url: settings.url, ssl: undefined },
    { url: settings.url, ssl: { rejectUnauthorized: true, ca: 'invalid' } },
    { ...settings, url: settings.url.replace('127.0.0.1', 'fixture.invalid') },
    { ...settings, url: settings.url.replace('5432', '5433') },
    { ...settings, url: settings.url.replace('/nexa_qa_bootstrap', '/other') },
  ])('rejects invalid driver settings %#', target => {
    expect(() => createDisposableInfDatabaseProbe(target as typeof settings, 'deletion')).toThrow(unavailable);
    expect(mockClientFactory).not.toHaveBeenCalled();
  });

  it('checks the TLS peer, accepts the read-only protocol and closes idempotently', async () => {
    const { client, stream, probe } = clientFixture();
    expect(probe.verifiedTls()).toBe(false);
    await expect(probe.query(begin)).rejects.toThrow(unavailable);
    await probe.connect();
    expect(probe.verifiedTls()).toBe(true);
    expect(checkServerIdentity).toHaveBeenCalledWith('127.0.0.1', {});
    await expect(probe.connect()).rejects.toThrow(unavailable);
    await probe.query(begin);
    await probe.query(infWorkerMetadataSql('deletion', 'disposable-ci'));
    await probe.query('ROLLBACK');
    await expect(probe.query(begin)).rejects.toThrow(unavailable);
    await probe.end();
    await probe.end();
    expect(client.end).toHaveBeenCalledTimes(1);
    expect(stream.destroy).toHaveBeenCalledTimes(1);
  });

  it.each(([
    [], [identity, identity], [{ ...identity, pid: '321' }], [{ ...identity, pid: 3.2 }],
    [{ ...identity, db: false }], [{ ...identity, login: 'other' }], [{ ...identity, effective: 'other' }],
    [{ ...identity, tls: false }], [{ ...identity, read_only: false }],
  ] as Record<string, unknown>[][]).map(rows => ({ rows })))('closes after failed identity attestation %#', async ({ rows }) => {
    const { client, stream, probe } = clientFixture();
    client.query.mockReset().mockResolvedValueOnce({ rows });
    await expect(probe.connect()).rejects.toThrow(unavailable);
    expect(probe.verifiedTls()).toBe(false);
    await probe.end();
    expect(stream.destroy).toHaveBeenCalledTimes(1);
  });

  it('rejects unverified and failed sockets and redacts close errors', async () => {
    const { client, stream, probe } = clientFixture();
    stream.authorized = false;
    await expect(probe.connect()).rejects.toThrow(unavailable);
    expect(client.query).not.toHaveBeenCalled();
    client.end.mockRejectedValueOnce(new Error('private driver details'));
    await expect(probe.end()).rejects.toThrow(unavailable);
    expect(stream.destroy).toHaveBeenCalled();
  });

  it('blocks further queries when the session changes or the socket reports an error', async () => {
    const { client, probe } = clientFixture();
    await probe.connect();
    client.query.mockResolvedValueOnce({ rows: [{ pid: 999 }] });
    await expect(probe.query(begin)).rejects.toThrow(unavailable);
    expect(client.query).not.toHaveBeenCalledWith(begin);
    const [, socketError] = client.on.mock.calls[0]!;
    socketError(new Error('private socket details'));
    expect(probe.verifiedTls()).toBe(false);
    await expect(probe.query('ROLLBACK')).rejects.toThrow(unavailable);
    await probe.end();
  });
});


