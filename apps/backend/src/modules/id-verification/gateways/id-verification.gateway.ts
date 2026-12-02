import { Logger, OnModuleDestroy } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  OnGatewayConnection,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import type { VerificationUpdatedEvent } from '@g88/shared';
import { corsOrigins } from '../../../common/cors-origins';
import { assertCurrentAccessTokenEpoch } from '../../auth/access-token-epoch';
import { currentSocketSessionIndexes, parseSocketSessionEpoch } from '../../../realtime/socket-session-epoch';
import { isAdminUserId } from '../admin.guard';

/**
 * Admin-only realtime for the ID verification queue.
 * Namespace `/admin` — clients (apps/admin useVerificationSocket) listen for
 * `verification:updated`.
 */
@WebSocketGateway({
  namespace: '/admin',
  cors: {
    origin: corsOrigins(),
    credentials: true,
  },
})
export class IdVerificationGateway implements OnGatewayInit, OnGatewayConnection, OnModuleDestroy {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(IdVerificationGateway.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private sweepRunning = false;

  constructor(
    private readonly jwt: JwtService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  afterInit(): void {
    this.logger.log('Admin WS ready');
    if (this.sweepTimer === null) {
      this.sweepTimer = setInterval(() => { void this.sweepAdminSessions(); }, 10_000);
      this.sweepTimer.unref?.();
    }
  }

  onModuleDestroy(): void {
    if (this.sweepTimer !== null) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  async sweepAdminSessions(): Promise<void> {
    if (this.sweepRunning || !this.server) return;
    this.sweepRunning = true;
    try {
      const sockets = await this.server.local.in('admins').fetchSockets();
      const allowed = await currentSocketSessionIndexes(this.db, sockets.map(socket => {
        const session: unknown = socket.data.sessionEpoch;
        return session;
      }));
      for (const [index, socket] of sockets.entries()) {
        const subject: unknown = socket.data.sessionEpoch?.subject;
        if (!allowed.has(index) || typeof subject !== 'string' || !isAdminUserId(subject)) {
          socket.disconnect(true);
        }
      }
    } catch {
      this.logger.error('Admin credential sweep unavailable');
      this.server.local.in('admins').disconnectSockets(true);
    } finally {
      this.sweepRunning = false;
    }
  }

  async handleConnection(client: Socket): Promise<void> {
    const token: unknown = client.handshake.auth?.['token'];
    if (typeof token !== 'string' || !token) {
      this.rejectConnection(client, 'missing token');
      return;
    }

    try {
      const payload: unknown = this.jwt.verify(token, {
        secret: process.env.JWT_SECRET!,
      });
      const epoch = parseSocketSessionEpoch(payload);
      if (!isAdminUserId(epoch.subject)) {
        this.rejectConnection(client, 'non-admin subject');
        return;
      }

      await assertCurrentAccessTokenEpoch(this.db, epoch);
      if (!client.connected) return;
      await client.join('admins');
      await assertCurrentAccessTokenEpoch(this.db, epoch);
      if (!client.connected) return;
      if (!isAdminUserId(epoch.subject) || epoch.expiresAt <= Math.floor(Date.now() / 1000)) {
        client.disconnect(true);
        return;
      }
      client.data.sessionEpoch = epoch;
    } catch {
      this.rejectConnection(client, 'invalid token');
    }
  }

  emitVerificationUpdate(update: VerificationUpdatedEvent): void {
    void this.deliverVerificationUpdate(update);
  }

  /** Best effort after persistence; never broadcast to the unvalidated room. */
  async deliverVerificationUpdate(update: VerificationUpdatedEvent): Promise<void> {
    if (!this.server) return;
    try {
      const sockets = await this.server.in('admins').fetchSockets();
      const allowed = await currentSocketSessionIndexes(this.db, sockets.map(socket => {
        const session: unknown = socket.data.sessionEpoch;
        return session;
      }));
      for (const [index, socket] of sockets.entries()) {
        const subject: unknown = socket.data.sessionEpoch?.subject;
        if (allowed.has(index) && typeof subject === 'string' && isAdminUserId(subject)) {
          this.server.to(socket.id).emit('verification:updated', update);
        }
      }
    } catch {
      this.logger.error('Admin verification delivery authorization unavailable');
    }
  }

  private rejectConnection(client: Socket, reason: string): void {
    this.logger.warn(`Rejected admin WS connection: ${reason}`);
    client.disconnect(true);
  }
}
