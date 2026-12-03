import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { Socket } from 'socket.io';

import { assertCurrentAccessTokenEpoch, parseAccessTokenEpoch } from '../modules/auth/access-token-epoch';
import { AdultEligibilityService } from '../modules/auth/adult-eligibility.service';
import type { SocketData } from '@g88/shared';

type AuthedSocket = Socket<Record<string, never>, Record<string, never>, Record<string, never>, SocketData>;

@Injectable()
export class WsJwtGuard implements CanActivate {
  private readonly logger = new Logger(WsJwtGuard.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly adultEligibility: AdultEligibilityService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const client = context.switchToWs().getClient<AuthedSocket>();
    const token: unknown = client.handshake.auth?.['token'];

    if (typeof token !== 'string' || !token) {
      client.disconnect(true);
      return false;
    }

    try {
      // Revalidate on every incoming event, not only the first handshake.
      const payload: unknown = this.jwt.verify(token, {
        secret: process.env.JWT_SECRET!,
      });
      const epoch = parseAccessTokenEpoch(payload);
      if (client.data.userId && client.data.userId !== epoch.subject) {
        throw new Error('Socket subject changed');
      }
      await assertCurrentAccessTokenEpoch(this.db, epoch);
      await this.adultEligibility.assertEligible(epoch.subject);
      client.data.userId = epoch.subject;
      return true;
    } catch {
      // Never send authentication or DOB details over the websocket.
      this.logger.warn('WS token or adult eligibility rejected');
      client.disconnect(true);
      return false;
    }
  }
}
