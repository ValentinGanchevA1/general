import type { JwtService } from '@nestjs/jwt';
import type { DataSource } from 'typeorm';
import { SocketEpochSweep, SOCKET_EPOCH_SWEEP_MS } from './socket-epoch-sweep';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

function fixture(id: string, token: string) {
  return { handshake: { auth: { token } }, data: { userId: id }, disconnect: jest.fn() };
}

function setup(sockets: ReturnType<typeof fixture>[], allowSubject?: (subject: string) => boolean) {
  const local = { fetchSockets: jest.fn().mockResolvedValue(sockets), disconnectSockets: jest.fn() };
  const query = jest.fn().mockResolvedValue([{ id: A, auth_version: 2 }]);
  const future = Math.floor(Date.now() / 1000) + 60;
  const verify = jest.fn((token: string): unknown => {
    switch (token) {
      case 'current': return { sub: A, auth_version: 2, exp: future };
      case 'stale': return { sub: A, auth_version: 1, exp: future };
      case 'legacy': return { sub: A, exp: future };
      case 'other': return { sub: B, auth_version: 2, exp: future };
      case 'expired': return { sub: A, auth_version: 2, exp: 1 };
      case 'no-exp': return { sub: A, auth_version: 2 };
      default: throw new Error('Invalid JWT');
    }
  });
  const failure = jest.fn();
  const sweep = new SocketEpochSweep(local, { verify } as unknown as JwtService,
    { query } as unknown as DataSource, failure, allowSubject);
  return { sweep, local, query, verify, failure };
}

describe('SocketEpochSweep', () => {
  it('batches account checks and denies stale, missing, expired and mismatched recipients', async () => {
    const current = fixture(A, 'current');
    const duplicate = fixture(A, 'current');
    const stale = fixture(A, 'stale');
    const legacy = fixture(A, 'legacy');
    const deleted = fixture(B, 'other');
    const mismatch = fixture(B, 'current');
    const expired = fixture(A, 'expired');
    const noExpiry = fixture(A, 'no-exp');
    const invalid = fixture(A, 'invalid');
    const { sweep, query } = setup([current, duplicate, stale, legacy, deleted, mismatch, expired, noExpiry, invalid]);
    await sweep.run();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('ANY($1::uuid[])'), [[A, B]]);
    for (const socket of [current, duplicate]) expect(socket.disconnect).not.toHaveBeenCalled();
    for (const socket of [stale, legacy, deleted, mismatch, expired, noExpiry, invalid]) {
      expect(socket.disconnect).toHaveBeenCalledWith(true);
    }
  });

  it('keeps only epoch-zero legacy credentials when the account remains at zero', async () => {
    const legacy = fixture(A, 'legacy');
    const { sweep, query } = setup([legacy]);
    query.mockResolvedValueOnce([{ id: A, auth_version: 0 }]);
    await sweep.run();
    expect(legacy.disconnect).not.toHaveBeenCalled();
  });

  it('denies a removed admin without SQL', async () => {
    const admin = fixture(A, 'current');
    const { sweep, query } = setup([admin], () => false);
    await sweep.run();
    expect(admin.disconnect).toHaveBeenCalledWith(true);
    expect(query).not.toHaveBeenCalled();
  });

  it('disconnects the namespace locally when PostgreSQL or the adapter fails', async () => {
    const { sweep, local, query, failure } = setup([fixture(A, 'current')]);
    query.mockRejectedValueOnce(new Error('private database detail'));
    await sweep.run();
    local.fetchSockets.mockRejectedValueOnce(new Error('adapter failed'));
    await sweep.run();
    expect(local.disconnectSockets).toHaveBeenCalledTimes(2);
    expect(local.disconnectSockets).toHaveBeenCalledWith(true);
    expect(failure.mock.calls).toEqual([[], []]);
  });

  it('does not query an empty namespace or overlap an in-flight reconciliation', async () => {
    const { sweep, local, query } = setup([]);
    let resolveFetch: ((sockets: ReturnType<typeof fixture>[]) => void) | undefined;
    local.fetchSockets.mockImplementationOnce(() => new Promise<ReturnType<typeof fixture>[]>((resolve) => {
      resolveFetch = resolve;
    }));
    const first = sweep.run();
    await sweep.run();
    expect(local.fetchSockets).toHaveBeenCalledTimes(1);
    resolveFetch?.([]);
    await first;
    expect(query).not.toHaveBeenCalled();
  });

  it('starts exactly one periodic check and releases its timer', () => {
    const { sweep } = setup([]);
    const interval = jest.spyOn(global, 'setInterval');
    const clear = jest.spyOn(global, 'clearInterval');
    try {
      sweep.start();
      sweep.start();
      expect(interval).toHaveBeenCalledTimes(1);
      expect(interval).toHaveBeenCalledWith(expect.any(Function), SOCKET_EPOCH_SWEEP_MS);
      sweep.stop();
      expect(clear).toHaveBeenCalledTimes(1);
    } finally {
      sweep.stop();
      interval.mockRestore();
      clear.mockRestore();
    }
  });
});
