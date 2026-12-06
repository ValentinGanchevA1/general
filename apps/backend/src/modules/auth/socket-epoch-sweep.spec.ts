import { SocketEpochSweep, SOCKET_EPOCH_SWEEP_MS } from './socket-epoch-sweep';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const future = () => Math.floor(Date.now() / 1000) + 60;

function fixture(id: string, version?: number, expiresAt = future(), subject = id) {
  return { data: { userId: id, sessionEpoch: { subject, version, expiresAt } }, disconnect: jest.fn() };
}

function setup(sockets: ReturnType<typeof fixture>[], allowSubject?: (subject: string) => boolean) {
  const local = { fetchSockets: jest.fn().mockResolvedValue(sockets), disconnectSockets: jest.fn() };
  const query = jest.fn().mockResolvedValue([{ id: A, auth_version: 2 }]);
  const failure = jest.fn();
  const sweep = new SocketEpochSweep(local, { query }, failure, allowSubject);
  return { sweep, local, query, failure };
}

describe('SocketEpochSweep', () => {
  it('batches account checks and denies stale, missing, expired and mismatched recipients', async () => {
    const current = fixture(A, 2);
    const duplicate = fixture(A, 2);
    const stale = fixture(A, 1);
    const legacy = fixture(A, 0);
    const deleted = fixture(B, 2);
    const mismatch = fixture(B, 2, future(), A);
    const expired = fixture(A, 2, 1);
    const noExpiry = fixture(A);
    const invalid = fixture(A, -1);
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
    const legacy = fixture(A, 0);
    const { sweep, query } = setup([legacy]);
    query.mockResolvedValueOnce([{ id: A, auth_version: 0 }]);
    await sweep.run();
    expect(legacy.disconnect).not.toHaveBeenCalled();
  });

  it('denies a removed admin without SQL', async () => {
    const admin = fixture(A, 2);
    const { sweep, query } = setup([admin], () => false);
    await sweep.run();
    expect(admin.disconnect).toHaveBeenCalledWith(true);
    expect(query).not.toHaveBeenCalled();
  });

  it('disconnects the namespace locally when PostgreSQL or the adapter fails', async () => {
    const { sweep, local, query, failure } = setup([fixture(A, 2)]);
    query.mockRejectedValueOnce(new Error('private database detail'));
    await sweep.run();
    local.fetchSockets.mockRejectedValueOnce(new Error('adapter failed'));
    await sweep.run();
    expect(local.disconnectSockets).toHaveBeenCalledTimes(2);
    expect(local.disconnectSockets).toHaveBeenCalledWith(true);
    expect(failure.mock.calls).toEqual([[], []]);
  });

  it('evicts sessions on both instances after the shared account epoch changes', async () => {
    const first = fixture(A, 2);
    const second = fixture(A, 2);
    const refreshed = fixture(A, 3);
    const nodeA = setup([first]);
    const nodeB = setup([second, refreshed]);
    const query = jest.fn().mockResolvedValue([{ id: A, auth_version: 3 }]);
    const remoteSweep = new SocketEpochSweep(nodeB.local, { query }, nodeB.failure);
    const localSweep = new SocketEpochSweep(nodeA.local, { query }, nodeA.failure);

    await Promise.all([localSweep.run(), remoteSweep.run()]);

    expect(first.disconnect).toHaveBeenCalledWith(true);
    expect(second.disconnect).toHaveBeenCalledWith(true);
    expect(refreshed.disconnect).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(2);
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
