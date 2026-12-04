import type { DataSource } from 'typeorm';
import { boundSocketSessionEpoch, currentSocketSessionIndexes } from '../../realtime/socket-session-epoch';

export const SOCKET_EPOCH_SWEEP_MS = 10_000;

interface EpochSocket {
  data: unknown;
  disconnect(close: boolean): unknown;
}

interface LocalSocketSource {
  fetchSockets(): Promise<readonly EpochSocket[]>;
  disconnectSockets(close: boolean): unknown;
}

/** Per-node, per-namespace reconciliation; not delivery-time authorization. */
export class SocketEpochSweep {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly local: LocalSocketSource,
    private readonly db: Pick<DataSource, 'query'>,
    private readonly onFailure: () => void,
    private readonly allowSubject: (subject: string) => boolean = () => true,
  ) {}

  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => { void this.run(); }, SOCKET_EPOCH_SWEEP_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const sockets = await this.local.fetchSockets();
      const candidates = sockets.map(socket => boundSocketSessionEpoch(socket.data, this.allowSubject));
      const allowed = await currentSocketSessionIndexes(this.db, candidates);
      for (const [index, socket] of sockets.entries()) {
        if (!allowed.has(index) || !boundSocketSessionEpoch(socket.data, this.allowSubject)) {
          socket.disconnect(true);
        }
      }
    } catch {
      // Do not retain local recipient memberships when the snapshot cannot be read.
      // No raw JWTs, database errors or account identifiers in this log path.
      this.onFailure();
      this.local.disconnectSockets(true);
    } finally {
      this.running = false;
    }
  }
}
