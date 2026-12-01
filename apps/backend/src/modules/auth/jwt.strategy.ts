import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { InjectDataSource } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { ExtractJwt, Strategy } from 'passport-jwt';

export interface JwtPayload {
  sub: string;
  email: string;
  auth_version?: number;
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

  async validate(payload: JwtPayload): Promise<{ id: string; email: string }> {
    if (!payload || typeof payload.sub !== 'string' || !isUUID(payload.sub)) {
      throw new UnauthorizedException();
    }
    // Legacy access tokens without a version are compatible only with the
    // initial credential epoch (migration 0051 sets auth_version to zero).
    const version = payload.auth_version === undefined ? 0 : payload.auth_version;
    if (!Number.isInteger(version) || version < 0 || version > 2_147_483_647) {
      throw new UnauthorizedException();
    }
    const rows = await this.db.query<Array<{ id: string }>>(
      `SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL AND auth_version = $2 LIMIT 1`,
      [payload.sub, version],
    );
    if (!rows[0]) {
      throw new UnauthorizedException({
        code: 'auth.session_changed',
        message: 'Your account session changed. Please sign in again.',
      });
    }
    return { id: payload.sub, email: payload.email };
  }
}
