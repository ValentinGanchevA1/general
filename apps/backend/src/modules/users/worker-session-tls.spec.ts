import type { QueryRunner } from 'typeorm';
import { assertWorkerSessionTls, resolveWorkerPostgresConnection } from './worker-session-tls';

const configuration = {
  raw: 'postgresql://fixture:synthetic@127.0.0.1:5432/fixture',
  strict: false, nodeEnv: 'test', ca: undefined, tlsOverride: undefined,
};

describe('restricted worker TLS policy', () => {
  it('permits plaintext only for non-production loopback without TLS settings', () => {
    expect(resolveWorkerPostgresConnection(configuration).ssl).toBeUndefined();
  });

  it.each([
    { raw: configuration.raw.replace('127.0.0.1', 'db.example.invalid') },
    { nodeEnv: 'production' },
    { strict: true },
    { raw: configuration.raw + '?sslmode=require' },
  ])('requires verified TLS for %j', override => {
    const settings = resolveWorkerPostgresConnection({ ...configuration, ...override });
    expect(settings.ssl?.rejectUnauthorized).toBe(true);
    expect(new URL(settings.url).searchParams.has('sslmode')).toBe(false);
  });

  it.each([
    { tlsOverride: '0' },
    { strict: true, raw: configuration.raw + '?sslmode=disable' },
    { raw: configuration.raw.replace('127.0.0.1', 'db.example.invalid') + '?sslmode=prefer' },
    { ca: 'not a certificate' },
  ])('rejects unsafe configuration without leaking it', override => {
    expect(() => resolveWorkerPostgresConnection({ ...configuration, ...override }))
      .toThrow('Restricted worker TLS unavailable');
  });

  it('rejects a plaintext checked-out client when TLS is required before metadata SQL', async () => {
    const query = jest.fn();
    const runner = { connect: jest.fn().mockResolvedValue({ connection: { stream: {} } }), query } as unknown as QueryRunner;
    await expect(assertWorkerSessionTls(runner, { ...configuration, nodeEnv: 'production' }))
      .rejects.toThrow('Restricted worker TLS unavailable');
    expect(query).not.toHaveBeenCalled();
  });

  it('does not perform another checkout or catalog query for explicitly permitted plaintext', async () => {
    const connect = jest.fn();
    const query = jest.fn();
    await expect(assertWorkerSessionTls({ connect, query } as unknown as QueryRunner, configuration)).resolves.toBeUndefined();
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
});
