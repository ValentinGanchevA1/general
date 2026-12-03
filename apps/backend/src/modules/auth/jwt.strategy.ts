import { recentAuthenticationTime } from './recent-auth';
import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { assertCurrentAccessTokenEpoch, parseAccessTokenEpoch } from './access-token-epoch';

export interface JwtPayload {
  sub: string;
  email: string;
  auth_version?: number;
  auth_time?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(@InjectDataSource() private readonly db: DataSource) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET!,
    });
  }

  async validate(payload: JwtPayload): Promise<{ id: string; email: string; authenticatedAt?: number }> {
    const epoch = parseAccessTokenEpoch(payload);
    await assertCurrentAccessTokenEpoch(this.db, epoch);
    const authenticatedAt = recentAuthenticationTime(payload.auth_time);
    return { id: epoch.subject, email: payload.email, ...(authenticatedAt === undefined ? {} : { authenticatedAt }) };
  }
}
