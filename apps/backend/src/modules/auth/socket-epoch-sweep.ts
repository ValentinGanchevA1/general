import type { JwtService } from '@nestjs/jwt';
import type { DataSource } from 'typeorm';
import { parseAccessTokenEpoch, type AccessTokenEpoch } from './access-token-epoch';

export const SOCKET_EPOCH_SWEEP_MS = 10_000;
const SUBJECT_BATCH_SIZE = 500;

interface EpochSocket {
  handshake: { auth: Record<string, unknown> };
  data: unknown;
  disconnect(close: boolean): unknown;
}

interface LocalSocketSource {
  fetchSockets(): Promise<readonly EpochSocket[]>;
  disconnectSockets(close: boolean): unknown;
}

interface Candidate {
  socket: EpochSocket;
  epoch: AccessTokenEpoch;
  expiresAt: number;
}

interface AccountEpochRow {
  id: string;
  auth_version: number;
}

function readCandidate(socket: EpochSocket, jwt: Pick<JwtService, 'verify'>, allowSubject: (subject: string) => boolean): Candidate {
  const token = socket.handshake.auth['token'];
  if (typeof token !== 'string' || !token) throw new Error('Missing socket credential');
  const payload: unknown = jwt.verify(token, { secret: process.env.JWT_SECRET! });
  const epoch = parseAccessTokenEpoch(payload);
  const claims = payload as Record<string, unknown>;
  const expiresAt = claims.exp;
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() / 1000) {
    throw new Error('Missing or expired socket credential');
  }
  if (typeof socket.data !== 'object' || socket.data === null ||
      (socket.data as Record<string, unknown>).userId !== epoch.subject || !allowSubject(epoch.subject)) {
    throw new Error('Socket identity is no longer authorized');
  }
  return { socket, epoch, expiresAt };
}

/** Per-node, per-namespace reconciliation; not delivery-time authorization. */
export class SocketEpochSweep {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly local: LocalSocketSource,
    private readonly jwt: Pick<JwtService, 'verify'>,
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
      const candidates: Candidate[] = [];
      for (const socket of sockets) {
        try {
          candidates.push(readCandidate(socket, this.jwt, this.allowSubject));
        } catch {
          socket.disconnect(true);
        }
      }
      const subjects = [...new Set(candidates.map(({ epoch }) => epoch.subject))];
      const versions = new Map<string, number>();
      for (let offset = 0; offset < subjects.length; offset += SUBJECT_BATCH_SIZE) {
        const batch = subjects.slice(offset, offset + SUBJECT_BATCH_SIZE);
        const rows = await this.db.query<AccountEpochRow[]>(
          `SELECT id, auth_version FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
          [batch],
        );
        for (const row of rows) versions.set(row.id, row.auth_version);
      }
      for (const { socket, epoch, expiresAt } of candidates) {
        if (versions.get(epoch.subject) !== epoch.version ||
            expiresAt <= Date.now() / 1000 || !this.allowSubject(epoch.subject)) {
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
