import { Logger } from '@nestjs/common';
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
import { parseSocketSessionEpoch } from '../../../realtime/socket-session-epoch';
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
export class IdVerificationGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(IdVerificationGateway.name);

  constructor(
    private readonly jwt: JwtService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  afterInit(): void {
    this.logger.log(`Admin WS ready. CORS: ${corsOrigins().join(', ')}`);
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
      if (epoch.expiresAt <= Math.floor(Date.now() / 1000)) {
        client.disconnect(true);
        return;
      }
      client.data.sessionEpoch = epoch;
    } catch {
      this.rejectConnection(client, 'invalid token');
    }
  }

  emitVerificationUpdate(update: VerificationUpdatedEvent): void {
    if (!this.server) {
      this.logger.warn('emitVerificationUpdate skipped: server not ready');
      return;
    }
    this.server.to('admins').emit('verification:updated', update);
  }

  private rejectConnection(client: Socket, reason: string): void {
    this.logger.warn(`Rejected admin WS connection: ${reason}`);
    client.disconnect(true);
  }
}
