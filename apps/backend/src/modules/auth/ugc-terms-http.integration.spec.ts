import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { AREA_CATEGORIES } from '@g88/shared';
import { JwtStrategy } from './jwt.strategy';
import { UgcTermsController } from './ugc-terms.controller';
import { UgcTermsAcceptanceService } from './ugc-terms-acceptance.service';
import { UgcTermsAcceptanceGuard } from './ugc-terms-acceptance.guard';
import { AlertsController } from '../alerts/alerts.controller';
import { AlertsService } from '../alerts/alerts.service';
import { StoriesController } from '../stories/stories.controller';
import { StoriesService } from '../stories/stories.service';
import { S3Service } from '../../common/s3.service';
import { UsersController } from '../users/users.controller';
import { UsersService } from '../users/users.service';
import { DeletionChallengeService } from '../users/deletion-challenge.service';

describe('UGC authorization over actual loopback HTTP (isolated service fixtures)', () => {
  const subject = randomUUID();
  const other = randomUUID();
  const hash = 'a'.repeat(64);
  const oldEnv = process.env;
  const accepted = new Map<string, { terms_sha256: string; accepted_at: Date }>();
  const create = jest.fn().mockResolvedValue({ id: 'fixture-alert' });
  const presign = jest.fn().mockResolvedValue({ fixture: true });
  const updateProfile = jest.fn().mockResolvedValue({ id: subject });
  const issue = jest.fn().mockResolvedValue({ fixture: true });
  const remove = jest.fn().mockResolvedValue(undefined);
  const query = jest.fn(async (sql: string, args: unknown[]) => {
    if (sql.includes('auth_version')) return [subject, other].includes(String(args[0])) && args[1] === 2 ? [{ id: args[0] }] : [];
    if (sql.includes('AS eligible')) return [{ eligible: true }];
    const key = String(args[0]) + ':' + String(args[1]);
    if (sql.startsWith('SELECT terms_sha256')) return accepted.has(key) ? [accepted.get(key)] : [];
    if (sql.startsWith('INSERT INTO user_ugc_terms_acceptances')) {
      if (!accepted.has(key)) accepted.set(key, { terms_sha256: String(args[2]), accepted_at: new Date() });
      return [];
    }
    throw new Error('Unexpected fixture query');
  });
  let app: INestApplication | undefined;
  let base: string;
  let token: string;
  let otherToken: string;
  let staleToken: string;

  beforeAll(async () => {
    process.env = { ...oldEnv, JWT_SECRET: randomUUID() + randomUUID(), NEXUS_REQUIRE_ADULT_AGE: 'true',
      NEXUS_REQUIRE_UGC_TERMS: 'true', NEXUS_TERMS_VERSION: 'fixture-v1', NEXUS_TERMS_SHA256: hash };
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({ secret: process.env.JWT_SECRET })],
      controllers: [UgcTermsController, AlertsController, StoriesController, UsersController],
      providers: [JwtStrategy, UgcTermsAcceptanceService, UgcTermsAcceptanceGuard,
        { provide: getDataSourceToken(), useValue: { query } },
        { provide: AlertsService, useValue: { create } },
        { provide: StoriesService, useValue: { presign, remove } },
        { provide: S3Service, useValue: {} },
        { provide: UsersService, useValue: { updateProfile } },
        { provide: DeletionChallengeService, useValue: { issue } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1');
    base = 'http://127.0.0.1:' + String((app.getHttpServer().address() as AddressInfo).port) + '/api/v1';
    const jwt = moduleRef.get(JwtService);
    const sign = (sub: string, auth_version: number) => jwt.sign({ sub, auth_version, email: 'fixture@example.invalid' }, { expiresIn: '5m' });
    token = sign(subject, 2);
    otherToken = sign(other, 2);
    staleToken = sign(subject, 1);
  });

  afterAll(async () => {
    try { await app?.close(); } finally { process.env = oldEnv; }
  });
  beforeEach(() => {
    accepted.clear();
    jest.clearAllMocks();
    process.env.NEXUS_TERMS_VERSION = 'fixture-v1';
    process.env.NEXUS_TERMS_SHA256 = hash;
  });

  function request(method: string, route: string, body?: object, bearer: string | null = token) {
    return fetch(base + route, { method, headers: {
      ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000) });
  }
  const alert = { category: AREA_CATEGORIES[0], body: 'fixture' };
  const terms = { accepted: true, termsVersion: 'fixture-v1', termsSha256: hash };
  const media = { contentType: 'image/png' };

  it('rejects anonymous and stale JWTs before the writer', async () => {
    expect((await request('POST', '/alerts', alert, null)).status).toBe(401);
    expect((await request('POST', '/alerts', alert, staleToken)).status).toBe(401);
    expect(create).not.toHaveBeenCalled();
  });

  it('denies posting and uploads until current terms are accepted, scoped to JWT subject', async () => {
    const denied = await request('POST', '/alerts', alert);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: 'legal.terms_acceptance_required' });
    expect((await request('POST', '/stories/presign', media)).status).toBe(403);
    expect(create).not.toHaveBeenCalled();
    expect(presign).not.toHaveBeenCalled();
    expect((await request('POST', '/auth/ugc-terms/accept', terms)).status).toBe(200);
    expect((await request('POST', '/alerts', alert)).status).toBe(201);
    expect((await request('POST', '/stories/presign', media)).status).toBe(200);
    expect(create).toHaveBeenCalledWith(subject, expect.objectContaining(alert));
    expect(presign).toHaveBeenCalledWith(subject, expect.objectContaining(media));
    expect((await request('POST', '/alerts', alert, otherToken)).status).toBe(403);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('validates literal acceptance, aliases, and revision binding over HTTP', async () => {
    for (const value of [false, 'true', 1]) {
      expect((await request('POST', '/auth/terms-acceptance', { ...terms, accepted: value })).status).toBe(400);
    }
    expect((await request('POST', '/auth/terms-acceptance', { ...terms, termsVersion: 'old' })).status).toBe(409);
    expect(accepted.size).toBe(0);
    expect((await request('POST', '/auth/terms-acceptance', terms)).status).toBe(200);
    const status = await request('GET', '/auth/ugc-terms');
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ accepted: true, termsVersion: terms.termsVersion });
    process.env.NEXUS_TERMS_VERSION = 'fixture-v2';
    expect((await request('POST', '/alerts', alert)).status).toBe(403);
    process.env.NEXUS_TERMS_VERSION = 'fixture-v1';
    process.env.NEXUS_TERMS_SHA256 = 'b'.repeat(64);
    expect((await request('POST', '/alerts', alert)).status).toBe(503);
    expect(create).not.toHaveBeenCalled();
  });

  it('allows privacy reduction, deletion challenge and story removal without acceptance', async () => {
    expect((await request('PATCH', '/users/me/profile', { visibility: 'private', showAge: false })).status).toBe(200);
    expect(updateProfile).toHaveBeenCalledWith(subject, expect.objectContaining({ visibility: 'private', showAge: false }));
    expect((await request('PATCH', '/users/me/profile', { visibility: 'private', bio: 'new' })).status).toBe(403);
    expect(updateProfile).toHaveBeenCalledTimes(1);
    expect((await request('POST', '/users/me/deletion-challenge')).status).toBe(201);
    expect(issue).toHaveBeenCalledWith(subject);
    expect((await request('DELETE', '/stories/' + other)).status).toBe(204);
    expect(remove).toHaveBeenCalledWith(subject, other);
  });
});
