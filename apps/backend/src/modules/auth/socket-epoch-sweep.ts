import type { DataSource } from 'typeorm';
import { boundSocketSessionEpoch, currentSocketSessionIndexes } from '../../realtime/socket-session-epoch';

export const SOCKET_EPOCH_SWEEP_MS = 10_000;
const SWEEP_DEADLINE_MS = 2_000;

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
  private generation = 0;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    private readonly local: LocalSocketSource,
    private readonly db: Pick<DataSource, 'query'>,
    private readonly onFailure: () => void,
    private readonly allowSubject: (subject: string) => boolean = () => true,
  ) {}

  start(): void {
    if (this.timer !== null) return;
    this.stopped = false;
    this.timer = setInterval(() => { void this.run(); }, SOCKET_EPOCH_SWEEP_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.stopped = true;
    this.generation += 1;
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }

  private failClosed(): void {
    this.onFailure();
    this.local.disconnectSockets(true);
  }

  async run(): Promise<void> {
    if (this.stopped) return;
    if (this.running) { this.failClosed(); return; }
    this.running = true;
    const generation = this.generation;
    let timedOut = false;
    const active = () => !this.stopped && !timedOut && generation === this.generation;
    const watchdog = setTimeout(() => {
      if (active()) {
        timedOut = true;
        this.failClosed();
      }
    }, SWEEP_DEADLINE_MS);
    this.watchdog = watchdog;
    watchdog.unref?.();
    try {
      const sockets = await this.local.fetchSockets();
      if (!active()) return;
      const candidates = sockets.map(socket => boundSocketSessionEpoch(socket.data, this.allowSubject));
      const allowed = await currentSocketSessionIndexes(this.db, candidates);
      if (!active()) return;
      for (const [index, socket] of sockets.entries()) {
        const original = candidates[index];
        const current = boundSocketSessionEpoch(socket.data, this.allowSubject);
        if (!allowed.has(index) || !original || !current || original.subject !== current.subject
          || original.version !== current.version || original.expiresAt !== current.expiresAt) {
          socket.disconnect(true);
        }
      }
    } catch {
      if (active()) this.failClosed();
    } finally {
      clearTimeout(watchdog);
      if (this.watchdog === watchdog) this.watchdog = null;
      this.running = false;
    }
  }
}
