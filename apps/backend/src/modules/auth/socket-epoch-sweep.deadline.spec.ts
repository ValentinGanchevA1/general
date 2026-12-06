import { SocketEpochSweep } from './socket-epoch-sweep';

const subject = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function fixture() {
  const socket = { data: { userId: subject, sessionEpoch: { subject, version: 2, expiresAt: Math.floor(Date.now() / 1000) + 60 } }, disconnect: jest.fn() };
  const local = { fetchSockets: jest.fn().mockResolvedValue([socket]), disconnectSockets: jest.fn() };
  const query = jest.fn();
  const onFailure = jest.fn();
  const sweep = new SocketEpochSweep(local, { query }, onFailure);
  return { socket, local, query, onFailure, sweep };
}
describe('bounded reusable socket epoch sweep', () => {
  afterEach(() => jest.useRealTimers());
  it('fails closed at deadline without overlapping a pending database query', async () => {
    jest.useFakeTimers();
    const h = fixture();
    let finish!: (rows: {id: string; auth_version: number}[]) => void;
    h.query.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = h.sweep.run();
    await Promise.resolve();
    jest.advanceTimersByTime(2_000);
    expect(h.local.disconnectSockets).toHaveBeenCalledWith(true);
    await h.sweep.run();
    expect(h.query).toHaveBeenCalledTimes(1);
    finish([]);
    await pending;
    expect(h.socket.disconnect).not.toHaveBeenCalled();
    h.sweep.stop();
  });
  it('discards late result after stop', async () => {
    const h = fixture();
    let finish!: (rows: {id: string; auth_version: number}[]) => void;
    h.query.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = h.sweep.run();
    await Promise.resolve();
    h.sweep.stop();
    finish([]);
    await pending;
    expect(h.socket.disconnect).not.toHaveBeenCalled();
    expect(h.local.disconnectSockets).not.toHaveBeenCalled();
  });
  it('rejects replaced metadata after the authoritative read', async () => {
    const h = fixture();
    h.query.mockImplementationOnce(async () => {
      h.socket.data.sessionEpoch.version = 3;
      return [{ id: subject, auth_version: 2 }];
    });
    await h.sweep.run();
    expect(h.socket.disconnect).toHaveBeenCalledWith(true);
  });
});
