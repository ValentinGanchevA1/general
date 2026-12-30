import { recentAuthenticationTime } from './recent-auth';
import { createHash, randomBytes, randomUUID } from 'crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryFailedError } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { OAuth2Client } from 'google-auth-library';

import type { LoginResponse, AuthTokens, AuthenticatedUser } from '@g88/shared';

import type { JwtPayload } from './jwt.strategy';
import { adultAgeGateEnabled, assertAdultDateOfBirth } from './adult-eligibility.service';

interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  display_name: string;
  avatar_url: string | null;
  verification_level: string;
  auth_version: number;
}

interface RefreshTokenRow {
  user_id: string;
  family: string;
  auth_version: number;
}

@Injectable()
export class AuthService {
  private static readonly BCRYPT_ROUNDS = 12;
  private static readonly REFRESH_TTL_DAYS = 30;

  private readonly googleClient: OAuth2Client;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly jwt: JwtService,
  ) {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    this.googleClient = new OAuth2Client(clientId);
  }

  async register(
    email: string,
    password: string,
    displayName: string,
    dateOfBirth?: string,
  ): Promise<LoginResponse> {
    if (adultAgeGateEnabled() && !dateOfBirth) {
      throw new BadRequestException({
        code: 'auth.age_required',
        message: 'Date of birth is required for NEXUS Social registration.',
      });
    }
    if (dateOfBirth !== undefined) assertAdultDateOfBirth(dateOfBirth);

    if (Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException({
        code: 'auth.password_too_long',
        message: 'Use no more than 72 UTF-8 bytes.',
      });
    }
    const passwordHash = await bcrypt.hash(password, AuthService.BCRYPT_ROUNDS);
    let rows: UserRow[];
    try {
      rows = await this.db.query<UserRow[]>(
        `INSERT INTO users (email, password_hash, display_name, visibility, date_of_birth)
              VALUES ($1, $2, $3, 'private', $4)
           RETURNING id, email, password_hash, display_name, avatar_url, verification_level, auth_version`,
        [email, passwordHash, displayName, dateOfBirth ?? null],
      );
    } catch (err) {
      if (err instanceof QueryFailedError && (err as QueryFailedError & { code: string }).code === '23505') {
        throw new ConflictException({ code: 'auth.email_taken', message: 'Email already in use' });
      }
      throw err;
    }

    const user = rows[0];
    if (!user) {
      throw new Error('Failed to create user account — database returned no rows');
    }

    const tokens = await this.issueTokens(user);
    return { user: this.toPublic(user), tokens };
  }

  async login(email: string, password: string): Promise<LoginResponse> {
    const rows = await this.db.query<UserRow[]>(
      `SELECT id, email, password_hash, display_name, avatar_url, verification_level, auth_version
         FROM users WHERE email = $1 AND deleted_at IS NULL LIMIT 1`,
      [email],
    );
    const user = rows[0];
    const valid = user?.password_hash
      ? await bcrypt.compare(password, user.password_hash)
      : false;

    if (!user || !valid) {
      throw new UnauthorizedException({ code: 'auth.invalid_credentials', message: 'Invalid email or password' });
    }

    const tokens = await this.issueTokens(user);
    return { user: this.toPublic(user), tokens };
  }

  async refresh(rawToken: string): Promise<AuthTokens> {
    const hash = sha256(rawToken);

    const claimed = await this.db.query<RefreshTokenRow[]>(
      `WITH claimed AS (
        UPDATE refresh_tokens
            SET revoked_at = NOW()
          WHERE token_hash = $1 AND expires_at > NOW() AND revoked_at IS NULL
          RETURNING user_id, family, auth_version
      ) SELECT user_id, family, auth_version FROM claimed`,
      [hash],
    );
    const stored = claimed[0];

    if (!stored) {
      const existing = await this.db.query<Pick<RefreshTokenRow, 'family'>[]>(
        `SELECT family FROM refresh_tokens WHERE token_hash = $1 LIMIT 1`,
        [hash],
      );
      if (existing[0]) {
        await this.revokeFamily(existing[0].family);
      }
      throw new UnauthorizedException({ code: 'auth.invalid_refresh', message: 'Invalid refresh token' });
    }

    const rows = await this.db.query<UserRow[]>(
      `SELECT id, email, password_hash, auth_version FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [stored.user_id],
    );
    if (!rows[0] || rows[0].auth_version !== stored.auth_version) {
      throw new UnauthorizedException({ code: 'auth.invalid_refresh', message: 'Invalid refresh token' });
    }
    return this.issueTokens(rows[0], stored.family);
  }

  async logout(rawToken: string): Promise<void> {
    const hash = sha256(rawToken);
    await this.db.query(
      `UPDATE refresh_tokens SET revoked_at = NOW()
        WHERE token_hash = $1 AND revoked_at IS NULL`,
      [hash],
    );
  }

  async googleOAuth(idToken: string): Promise<LoginResponse> {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID not configured');

    let googleId: string;
    let authenticatedAt: number | undefined;
    let email: string;
    let name: string | undefined;
    let picture: string | undefined;

    try {
      const ticket = await this.googleClient.verifyIdToken({ idToken, audience: clientId });
      const p = ticket.getPayload();
      if (!p?.sub || !p.email || p.email_verified !== true) {
        throw new Error('missing claims or unverified email');
      }
      googleId = p.sub;
      authenticatedAt = recentAuthenticationTime((p as { auth_time?: unknown }).auth_time);
      email = p.email;
      name = p.name ?? undefined;
      picture = p.picture ?? undefined;
    } catch {
      throw new UnauthorizedException({ code: 'auth.oauth_failed', message: 'Google token verification failed' });
    }

    const existing = await this.db.query<UserRow[]>(
      `SELECT id, email, display_name, avatar_url, verification_level, auth_version
         FROM users
        WHERE (google_id = $1 OR email = $2) AND deleted_at IS NULL
        LIMIT 1`,
      [googleId, email],
    );

    let user: UserRow;
    const found = existing[0];
    if (found) {
      user = found;
      await this.db.query(
        `UPDATE users
            SET google_id = COALESCE(google_id, $1),
                verification_level = CASE
                  WHEN verification_level = 'none' THEN 'email'
                  ELSE verification_level
                END,
                email_verified_at = COALESCE(email_verified_at, NOW()),
                updated_at = NOW()
          WHERE id = $2`,
        [googleId, user.id],
      );
      const refreshed = await this.db.query<UserRow[]>(
        `SELECT id, email, display_name, avatar_url, verification_level, auth_version
           FROM users WHERE id = $1`,
        [user.id],
      );
      if (refreshed[0]) user = refreshed[0];
    } else {
      const rows = await this.db.query<UserRow[]>(
        `INSERT INTO users (email, display_name, avatar_url, google_id, verification_level, email_verified_at, visibility)
              VALUES ($1, $2, $3, $4, 'email', NOW(), 'private')
           RETURNING id, email, display_name, avatar_url, verification_level, auth_version`,
        [email, name ?? email.split('@')[0], picture ?? null, googleId],
      );
      const inserted = rows[0];
      if (!inserted) {
        throw new Error('Failed to create Google OAuth account — database returned no rows');
      }
      user = inserted;
    }

    const tokens = await this.issueTokens(user, undefined, authenticatedAt);
    return { user: this.toPublic(user), tokens };
  }

  async completeAge(userId: string, dateOfBirth: string): Promise<void> {
    assertAdultDateOfBirth(dateOfBirth);
    // Treat age completion as a bootstrap flow. Do not grant public visibility.
    // An existing DOB cannot silently be overwritten to bypass eligibility.
    const [updated] = await this.db.query<Array<{ id: string }>>(
      `WITH updated AS (
        UPDATE users
            SET date_of_birth = $2::date,
                visibility = 'private',
                updated_at = NOW()
          WHERE id = $1
            AND deleted_at IS NULL
            AND (date_of_birth IS NULL OR date_of_birth = $2::date)
          RETURNING id
      ) SELECT id FROM updated`,
      [userId, dateOfBirth],
    );
    if (!updated) {
      throw new ConflictException({
        code: 'auth.age_completion_unavailable',
        message: 'Age eligibility could not be completed. Contact support.',
      });
    }
  }

  async me(userId: string): Promise<AuthenticatedUser> {
    const rows = await this.db.query<UserRow[]>(
      `SELECT id, email, display_name, avatar_url, verification_level, auth_version
         FROM users WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [userId],
    );
    if (!rows[0]) throw new UnauthorizedException();
    return this.toPublic(rows[0]);
  }

  private async issueTokens(
    user: Pick<UserRow, 'id' | 'email' | 'auth_version'>,
    family?: string,
    authenticatedAt?: number,
  ): Promise<AuthTokens> {
    const rawRefreshToken = randomBytes(32).toString('hex');
    const tokenHash = sha256(rawRefreshToken);
    const tokenFamily = family ?? randomUUID();
    const expiresAt = new Date(Date.now() + AuthService.REFRESH_TTL_DAYS * 86_400_000);

    const inserted = await this.db.query<Array<{ id: string }>>(
      `INSERT INTO refresh_tokens (user_id, token_hash, family, expires_at, auth_version)
       SELECT id, $2, $3, $4, auth_version FROM users
        WHERE id = $1 AND auth_version = $5 AND deleted_at IS NULL FOR SHARE
       RETURNING id`,
      [user.id, tokenHash, tokenFamily, expiresAt.toISOString(), user.auth_version],
    );
    // An in-flight login/refresh using the old version cannot recreate a session after reset.
    if (!inserted[0]) {
      throw new UnauthorizedException({ code: 'auth.session_changed', message: 'Your account credentials changed. Please sign in again.' });
    }

    const payload: JwtPayload = { sub: user.id, email: user.email, auth_version: user.auth_version, ...(authenticatedAt === undefined ? {} : { auth_time: authenticatedAt }) };
    const accessToken = this.jwt.sign(payload);
    const decoded = this.jwt.decode(accessToken) as { exp: number };

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresAt: new Date(decoded.exp * 1000).toISOString(),
    };
  }

  private async revokeFamily(family: string): Promise<void> {
    await this.db.query(
      `UPDATE refresh_tokens SET revoked_at = NOW()
        WHERE family = $1 AND revoked_at IS NULL`,
      [family],
    );
  }

  private toPublic(user: UserRow): AuthenticatedUser {
    return {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      avatarUrl: user.avatar_url,
      verification: user.verification_level as AuthenticatedUser['verification'],
    };
  }
}

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}
