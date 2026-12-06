import { Logger, OnModuleDestroy } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import type { VerificationUpdatedEvent } from '@g88/shared';
import { corsOrigins } from '../../../common/cors-origins';
import { assertCurrentAccessTokenEpoch } from '../../auth/access-token-epoch';
import { boundSocketSessionEpoch, currentSocketSessionIndexes, parseSocketSessionEpoch, type SocketSessionEpoch } from '../../../realtime/socket-session-epoch';
import { SessionRevocationNotifier } from '../../auth/session-revocation-notifier';
import { isAdminUserId } from '../admin.guard';
import { shouldUseSocketIoRedisAdapter } from '../../../realtime/socket-io-redis.config';

type AdminData = { userId: string; sessionEpoch: SocketSessionEpoch };
interface AdminEvents {
  'verification:updated': (update: VerificationUpdatedEvent) => void;
}
interface AdminInterServerEvents {
  'auth:session-changed': (subject: string) => void;
  'admin:verification-update': (update: VerificationUpdatedEvent) => void;
}
type AdminNamespace = Namespace<Record<string, never>, AdminEvents, AdminInterServerEvents, AdminData>;
type AdminSocket = Socket<Record<string, never>, AdminEvents, AdminInterServerEvents, AdminData>;

@WebSocketGateway({
  namespace: '/admin',
  cors: { origin: corsOrigins(), credentials: true },
})
export class IdVerificationGateway implements OnGatewayInit, OnGatewayConnection, OnModuleDestroy {
  @WebSocketServer()
  server!: AdminNamespace;

  private readonly logger = new Logger(IdVerificationGateway.name);
  private timer?: ReturnType<typeof setInterval>;
  private watchdog?: ReturnType<typeof setTimeout>;
  private unsubscribe?: () => void;
  private running = false;
  private stopped = false;
  private deliveriesInFlight = 0;

  constructor(
    private readonly jwt: JwtService,
    @InjectDataSource() private readonly db: DataSource,
    private readonly revocations: SessionRevocationNotifier,
  ) {}

  afterInit(): void {
    if (this.timer) return;
    this.stopped = false;
    this.server.use((client, next) => {
      void this.authorizeHandshake(client).then(
        () => next(),
        () => next(new Error('Unauthorized')),
      );
    });
    this.server.on('auth:session-changed', this.onRemoteRevocation);
    this.server.on('admin:verification-update', this.onRemoteUpdate);
    this.unsubscribe = this.revocations.subscribe(subject => {
      this.onRemoteRevocation(subject);
      try {
        if (shouldUseSocketIoRedisAdapter()) this.server.serverSideEmit('auth:session-changed', subject);
      } catch {
        this.logger.warn('Admin revocation hint unavailable; using DB sweep');
      }
    });
    this.timer = setInterval(() => { void this.sweepSessions(); }, 10_000);
    this.timer.unref?.();
  }

  private readonly onRemoteRevocation = (subject: string): void => {
    if (typeof subject !== 'string' || this.stopped) return;
    // A hint cannot authorize a session. Recheck all local admin recipients.
    if (this.running) {
      this.server.local.disconnectSockets(true);
      return;
    }
    void this.sweepSessions();
  };

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.watchdog) clearTimeout(this.watchdog);
    this.timer = undefined;
    this.watchdog = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.server?.off('auth:session-changed', this.onRemoteRevocation);
    this.server?.off('admin:verification-update', this.onRemoteUpdate);
  }

  async authorizeHandshake(client: AdminSocket): Promise<void> {
    const token: unknown = client.handshake.auth?.['token'];
    if (typeof token !== 'string' || !token || !process.env.JWT_SECRET) throw new Error('Unauthorized');
    const payload = this.jwt.verify<Record<string, unknown>>(token, {
      secret: process.env.JWT_SECRET,
    });
    const epoch = parseSocketSessionEpoch(payload);
    if (!isAdminUserId(epoch.subject)) throw new Error('Unauthorized');
    await assertCurrentAccessTokenEpoch(this.db, epoch);
    const data: AdminData = { userId: epoch.subject, sessionEpoch: epoch };
    if (this.stopped || !this.isEligible(data)) throw new Error('Unauthorized');
    client.data = data;
  }

  private isEligible(data: AdminData): boolean {
    return boundSocketSessionEpoch(data, isAdminUserId) !== undefined;
  }

  private sameEpoch(data: AdminData, previous: SocketSessionEpoch | undefined): boolean {
    const current = boundSocketSessionEpoch(data, isAdminUserId);
    return !!previous && !!current && current.subject === previous.subject
      && current.version === previous.version && current.expiresAt === previous.expiresAt;
  }

  async handleConnection(client: AdminSocket): Promise<void> {
    const epoch = boundSocketSessionEpoch(client.data, isAdminUserId);
    if (this.stopped || !epoch) {
      client.disconnect(true);
      return;
    }
    try {
      await assertCurrentAccessTokenEpoch(this.db, epoch);
      if (this.stopped || !client.connected || !this.sameEpoch(client.data, epoch)) {
        client.disconnect(true);
        return;
      }
      await client.join('admins');
      await assertCurrentAccessTokenEpoch(this.db, epoch);
      if (this.stopped || !client.connected || !this.sameEpoch(client.data, epoch)) {
        client.disconnect(true);
      }
    } catch {
      client.disconnect(true);
    }
  }

  async sweepSessions(): Promise<void> {
    if (!this.server || this.stopped) return;
    if (this.running) {
      this.server.local.disconnectSockets(true);
      return;
    }
    this.running = true;
    let timedOut = false;
    const watchdog = setTimeout(() => {
      timedOut = true;
      if (!this.stopped) this.server.local.disconnectSockets(true);
    }, 2_000);
    this.watchdog = watchdog;
    watchdog.unref?.();
    try {
      const sockets = await this.server.local.fetchSockets();
      if (timedOut || this.stopped || this.watchdog !== watchdog) return;
      const eligible = sockets.filter(socket => {
        if (this.isEligible(socket.data)) return true;
        socket.disconnect(true);
        return false;
      });
      if (!eligible.length) return;
      const epochs = eligible.map(socket => boundSocketSessionEpoch(socket.data, isAdminUserId));
      const allowed = await currentSocketSessionIndexes(this.db, epochs);
      if (timedOut || this.stopped || this.watchdog !== watchdog) return;
      for (const [index, socket] of eligible.entries()) {
        if (!allowed.has(index) || !this.sameEpoch(socket.data, epochs[index])) {
          socket.disconnect(true);
        }
      }
    } catch {
      if (!timedOut && !this.stopped && this.watchdog === watchdog) {
        this.logger.warn('Admin session verification failed; disconnecting local sockets');
        this.server.local.disconnectSockets(true);
      }
    } finally {
      clearTimeout(watchdog);
      if (this.watchdog === watchdog) this.watchdog = undefined;
      this.running = false;
    }
  }

  private readonly onRemoteUpdate = (update: VerificationUpdatedEvent): void => {
    void this.deliverLocalUpdate(update);
  };

  private async deliverLocalUpdate(update: VerificationUpdatedEvent): Promise<void> {
    if (!this.server || this.stopped) return;
    if (this.deliveriesInFlight >= 8) {
      // Fail closed on overload; reconnect forces the client to reload the queue.
      this.server.local.disconnectSockets(true);
      return;
    }
    this.deliveriesInFlight += 1;
    let timedOut = false;
    const watchdog = setTimeout(() => {
      timedOut = true;
      if (!this.stopped) this.server.local.disconnectSockets(true);
    }, 2_000);
    watchdog.unref?.();
    try {
      const eligible = [...this.server.sockets.values()].filter(socket => {
        if (!socket.rooms.has('admins')) return false;
        if (this.isEligible(socket.data)) return true;
        socket.disconnect(true);
        return false;
      });
      if (!eligible.length) return;
      const epochs = eligible.map(socket => boundSocketSessionEpoch(socket.data, isAdminUserId));
      const allowed = await currentSocketSessionIndexes(this.db, epochs);
      if (timedOut || this.stopped) return;
      for (const [index, socket] of eligible.entries()) {
        if (!socket.connected || !socket.rooms.has('admins')) continue;
        if (!allowed.has(index) || !this.sameEpoch(socket.data, epochs[index])) {
          socket.disconnect(true);
          continue;
        }
        // Direct local socket emission, not a Redis-backed room broadcast.
        socket.emit('verification:updated', update);
      }
    } catch {
      this.logger.warn('Admin event authorization failed; dropping update');
      if (!this.stopped) this.server.local.disconnectSockets(true);
    } finally {
      clearTimeout(watchdog);
      this.deliveriesInFlight -= 1;
    }
  }

  emitVerificationUpdate(update: VerificationUpdatedEvent): void {
    if (!this.server || this.stopped) return;
    void this.deliverLocalUpdate(update);
    try {
      if (shouldUseSocketIoRedisAdapter()) this.server.serverSideEmit('admin:verification-update', update);
    } catch {
      this.logger.warn('Admin event fanout unavailable');
    }
  }
}
