import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import type Redis from 'ioredis';

function targets(db: string, redis: string): void {
  const d = new URL(db);
  const r = new URL(redis);
  if (d.protocol !== 'postgresql:' || d.hostname !== '127.0.0.1' || d.port !== '5432' ||
      d.username !== 'nexa_qa' || !d.password || d.pathname !== '/nexa_app_di' || d.search || d.hash ||
      r.href !== 'redis://127.0.0.1:6379/14') throw new Error('Rejected AppModule disposable targets');
}
describe('AppModule target fence', () => {
  const db = 'postgresql://nexa_qa:synthetic@127.0.0.1:5432/nexa_app_di';
  const redis = 'redis://127.0.0.1:6379/14';
  it('rejects remote targets, other databases and connection overrides', () => {
    for (const bad of [db.replace('127.0.0.1','example.invalid'), db.replace('nexa_app_di','postgres'), db+'?sslmode=disable', db.replace(':synthetic','')]) {
      expect(() => targets(bad, redis)).toThrow();
    }
    expect(() => targets(db, redis.replace('/14','/0'))).toThrow();
    expect(() => targets(db, redis.replace('127.0.0.1','example.invalid'))).toThrow();
    expect(() => targets(db, redis)).not.toThrow();
  });
});
const enabled = process.env.APP_DI_ACK_DISPOSABLE === 'YES';
const suite = enabled ? describe : describe.skip;
suite('Full AppModule disposable lifecycle', () => {
  jest.setTimeout(120000);
  it('initializes all modules, persists Terms through HTTP and closes real connections', async () => {
    if (process.env.GITHUB_ACTIONS !== 'true' || process.env.NODE_ENV !== 'test') throw new Error('Disposable CI only');
    const database = process.env.APP_DI_DATABASE_URL ?? '';
    const redisUrl = process.env.APP_DI_REDIS_URL ?? '';
    targets(database, redisUrl);
    const original = process.env;
    const originalFetch = globalThis.fetch;
    const subject = randomUUID();
    const hash = 'a'.repeat(64);
    let moduleRef: TestingModule | undefined;
    let app: INestApplication | undefined;
    let db: DataSource | undefined;
    let redis: Redis | undefined;
    // Allowlist application configuration; do not inherit real provider credentials.
    process.env = { NODE_ENV: 'test', DATABASE_URL: database, REDIS_URL: redisUrl,
      JWT_SECRET: randomUUID()+randomUUID(), ACCOUNT_CLEANUP_ENABLED: 'false',
      NEXUS_REQUIRE_ADULT_AGE: 'true', NEXUS_REQUIRE_UGC_TERMS: 'true',
      NEXUS_TERMS_VERSION: 'di-fixture-v1', NEXUS_TERMS_SHA256: hash,
      AWS_EC2_METADATA_DISABLED: 'true', SOCKET_IO_REDIS_ADAPTER: 'disabled' };
    let externalCalls = 0;
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') { externalCalls++; throw new Error('External HTTP forbidden in fixture'); }
      return originalFetch(input, init);
    };
    try {
      const { AppModule } = await import('./app.module');
      const { REDIS_CLIENT } = await import('./config/redis.provider');
      const { S3Service } = await import('./common/s3.service');
      const { PasswordResetMailer } = await import('./modules/auth/password-reset-mailer');
      const fail = async () => { externalCalls++; throw new Error('External provider forbidden in fixture'); };
      // Keep all internal providers and guards real; only external I/O boundaries replaced.
      moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(S3Service).useValue(new Proxy({}, { get: (_target, key) => typeof key === 'string' && !['then','onModuleInit','onModuleDestroy','onApplicationBootstrap','onApplicationShutdown','beforeApplicationShutdown'].includes(key) ? fail : undefined }))
        .compile();
      const mailer = moduleRef.get(PasswordResetMailer);
      jest.spyOn(mailer, 'send').mockImplementation(fail);
      db = moduleRef.get<DataSource>(DataSource);
      if (!db) throw new Error('Missing AppModule DataSource');
      redis = moduleRef.get<Redis>(REDIS_CLIENT);
      const [identity] = await db.query<Array<{ db: string; role: string; version: number }>>("SELECT current_database() AS db, current_user AS role, current_setting('server_version_num')::integer AS version");
      if (!identity) throw new Error('Missing disposable database identity');
      expect(identity).toMatchObject({ db: 'nexa_app_di', role: 'nexa_qa' });
      expect(Math.floor(identity.version / 10000)).toBe(17);
      const expected = readdirSync(join(__dirname, '../migrations')).filter(n=>n.endsWith('.sql')).sort();
      expect(expected).toHaveLength(74);
      const rows = await db.query<Array<{filename:string}>>('SELECT filename FROM public.schema_migrations ORDER BY filename');
      expect(rows.map(row=>row.filename)).toEqual(expected);
      expect(await db.query('SELECT COUNT(*)::int AS n FROM users')).toEqual([{n:0}]);
      expect(await redis.ping()).toBe('PONG');
      expect(await redis.dbsize()).toBe(0);
      await db.query("INSERT INTO users (id,email,display_name,verification_level,visibility,date_of_birth,auth_version) VALUES ($1,$2,'Synthetic','phone','private','1990-01-01',2)",[subject,subject+'@invalid.example']);
      app = moduleRef.createNestApplication();
      app.setGlobalPrefix('api/v1');
      app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
      await app.listen(0,'127.0.0.1');
      const address = app.getHttpServer().address() as AddressInfo;
      const base = 'http://127.0.0.1:'+address.port+'/api/v1';
      const jwt = moduleRef.get(JwtService);
      const token = jwt.sign({sub:subject,email:subject+'@invalid.example',auth_version:2});
      const stale = jwt.sign({sub:subject,email:subject+'@invalid.example',auth_version:1});
      const request = (method:string,path:string,body?:object,bearer:string|null=token) => fetch(base+path,{method,headers:{...(bearer?{authorization:'Bearer '+bearer}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(5000)});
      expect((await request('GET','/health')).status).toBe(200);
      expect((await request('GET','/health/ready')).status).toBe(200);
      const media = {contentType:'image/png'};
      expect((await request('GET','/auth/ugc-terms',undefined,null)).status).toBe(401);
      expect((await request('GET','/auth/ugc-terms',undefined,stale)).status).toBe(401);
      expect(await (await request('GET','/auth/ugc-terms')).json()).toMatchObject({required:true,accepted:false});
      expect((await request('POST','/stories/presign',media)).status).toBe(403);
      expect((await request('POST','/auth/ugc-terms/accept',{accepted:false,termsVersion:'di-fixture-v1',termsSha256:hash})).status).toBe(400);
      expect((await request('POST','/auth/terms-acceptance',{accepted:true,termsVersion:'old',termsSha256:hash})).status).toBe(409);
      expect((await request('POST','/auth/ugc-terms/accept',{accepted:true,termsVersion:'di-fixture-v1',termsSha256:hash})).status).toBe(200);
      expect(await (await request('GET','/auth/terms-acceptance')).json()).toMatchObject({accepted:true,termsSha256:hash});
      expect(await db.query('SELECT terms_version,terms_sha256 FROM user_ugc_terms_acceptances WHERE user_id=$1',[subject])).toEqual([{terms_version:'di-fixture-v1',terms_sha256:hash}]);
      process.env.NEXUS_TERMS_VERSION='di-fixture-v2';
      expect((await request('POST','/stories/presign',media)).status).toBe(403);
      process.env.NEXUS_TERMS_VERSION='di-fixture-v1';
      process.env.NEXUS_TERMS_SHA256='b'.repeat(64);
      expect((await request('POST','/stories/presign',media)).status).toBe(503);
      expect(externalCalls).toBe(0);
      const server = app.getHttpServer() as { listening:boolean };
      const closedRedis = redis;
      const disconnect = jest.spyOn(closedRedis, 'disconnect');
      // ioredis disconnect() initiates socket closure; the end event is asynchronous.
      // Observe the actual terminal event before test cleanup can disconnect it.
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onEnd: (() => void) | undefined;
      const ended = new Promise<boolean>(resolve => {
        onEnd = () => resolve(true);
        closedRedis.once('end', onEnd);
        timer = setTimeout(() => resolve(false), 3000);
      });
      try {
        await app.close();
        app=undefined; moduleRef=undefined;
        expect(disconnect).toHaveBeenCalled();
        expect(await ended).toBe(true);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (onEnd) closedRedis.removeListener('end', onEnd);
        disconnect.mockRestore();
      }
      expect(server.listening).toBe(false);
      expect(db.isInitialized).toBe(false);
      expect(redis.status).toBe('end');
      expect(externalCalls).toBe(0);
    } finally {
      try { if (app) await app.close(); else if (moduleRef) await moduleRef.close(); }
      finally { if (db?.isInitialized) await db.destroy(); redis?.disconnect(); globalThis.fetch=originalFetch; process.env=original; }
    }
  });
});
