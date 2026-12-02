import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { assertCurrentAccessTokenEpoch, parseAccessTokenEpoch } from '../../auth/access-token-epoch';
import {
  OnGatewayConnection,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import type { VerificationUpdatedEvent } from '@g88/shared';
import { corsOrigins } from '../../../common/cors-origins';
import type { JwtPayload } from '../../auth/jwt.strategy';
import { hasAdminScope } from '../admin.guard';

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

  constructor(private readonly jwt: JwtService, @InjectDataSource() private readonly db: DataSource) {}

  afterInit(): void {
    this.logger.log(`Admin WS ready. CORS: ${corsOrigins().join(', ')}`);
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = client.handshake.auth?.['token'] as string | undefined;
    if (!token) {
      this.rejectConnection(client, 'missing token');
      return;
    }

    try {
      const payload = this.jwt.verify<JwtPayload & { exp?: number }>(token, {
        secret: process.env.JWT_SECRET!,
      });
      if (!hasAdminScope(payload.sub, 'reviewer')) {
        this.rejectConnection(client, 'non-admin subject');
        return;
      }

      const epoch = parseAccessTokenEpoch(payload);
      await assertCurrentAccessTokenEpoch(this.db, epoch);
      if (!Number.isInteger(payload.exp) || payload.exp! <= Date.now() / 1000) throw new Error('invalid expiry');
      client.data.reviewerSession = { sub: epoch.subject, auth_version: epoch.version, exp: payload.exp };
      await client.join('admins');
    } catch {
      this.rejectConnection(client, 'invalid token');
    }
  }

  async emitVerificationUpdate(update: VerificationUpdatedEvent): Promise<void> {
    if (!this.server) {
      this.logger.warn('emitVerificationUpdate skipped: server not ready');
      return;
    }
    // Reauthorize existing sockets before delivering sensitive queue events.
    // No blanket room emit: revoked allowlists, expired tokens and reset epochs fail closed.
    try {
      const sockets = await this.server.in('admins').fetchSockets();
      await Promise.all(sockets.map(async socket => {
        try {
          const session: unknown = socket.data.reviewerSession;
          if (typeof session !== 'object' || session === null || !('exp' in session) ||
              typeof session.exp !== 'number' || !Number.isInteger(session.exp) ||
              session.exp <= Date.now() / 1000) throw new Error('invalid expiry');
          const epoch = parseAccessTokenEpoch(session);
          if (!hasAdminScope(epoch.subject, 'reviewer')) throw new Error('scope removed');
          await assertCurrentAccessTokenEpoch(this.db, epoch);
          socket.emit('verification:updated', update);
        } catch { socket.disconnect(true); }
      }));
    } catch { this.logger.warn('Verification update delivery unavailable'); }
  }

  private rejectConnection(client: Socket, reason: string): void {
    this.logger.warn(`Rejected admin WS connection: ${reason}`);
    client.disconnect(true);
  }
}
