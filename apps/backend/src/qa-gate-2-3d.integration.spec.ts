/** Real AppModule + HTTP + Socket.IO on the existing restricted disposable DB. */
import type { AddressInfo } from 'node:net';
import { createHmac, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import Redis from 'ioredis';
import type { AdminContentReportPage, LoginResponse, DiscoveryResponse, AckResult, WorldDefinition, DeleteAccountRequest, IssueDeletionChallengeResponse } from '@g88/shared';
import { REDIS_CLIENT } from './config/redis.provider';
import { PasswordResetMailer } from './modules/auth/password-reset-mailer';
import { DeletionChallengeService } from './modules/users/deletion-challenge.service';
import { RekognitionService } from './modules/id-verification/rekognition.service';
import { PrivilegedDbConnections } from './common/privileged-db-connections';
import { PostHogPrivacyService } from './modules/analytics/posthog-privacy.service';
import { S3Service } from './common/s3.service';
import { validateDeletionTarget } from './modules/users/account-deletion-worker';
import { executeDeletionCapability } from './modules/users/account-deletion-capability';
import { assertWorkerSessionTls, resolveWorkerPostgresConnection } from './modules/users/worker-session-tls';

import { SocketIoWireClient } from './realtime/socket-io-wire-test-client';
import { RealtimeGateway } from './realtime/realtime.gateway';



function safeDb(raw: string | undefined, user: string): boolean {
  try {
    const u=new URL(raw ?? '');
    return u.protocol==='postgresql:' && u.hostname==='127.0.0.1' && u.port==='5432'
      && u.pathname==='/nexa_qa_bootstrap' && u.username===user && Boolean(u.password) && !u.search && !u.hash;
  } catch { return false; }
}
const optedIn=process.env.NEXUS_GATE_23D_DISPOSABLE==='1';
const safe=process.env.GITHUB_ACTIONS==='true' && optedIn
  && process.env.NEXUS_MIG_A05_STAGING_CANDIDATE==='1'
  && Boolean(process.env.DATABASE_SSL_CA_PEM) && !process.env.NODE_TLS_REJECT_UNAUTHORIZED
  && safeDb(process.env.DATABASE_URL,'nexus_staging_runtime')
  && safeDb(process.env.ACCOUNT_DELETION_DATABASE_URL,'nexus_staging_deletion_worker')
  && safeDb(process.env.MODERATION_DATABASE_URL,'nexus_qa_moderation')
  && safeDb(process.env.ANALYTICS_PRIVACY_DATABASE_URL,'nexus_qa_analytics_privacy')
  && safeDb(process.env.QA_CLEANUP_OBSERVER_URL,'nexus_qa_cleanup_observer')
  && process.env.REDIS_URL==='redis://127.0.0.1:6379/15'
  && process.env.ACCOUNT_DELETION_REQUIRE_WORKER==='true';
if(optedIn && !safe) throw new Error('Gate 2.3D refuses non-disposable configuration');
const suite=safe?describe:describe.skip;
jest.setTimeout(120000);

describe('account-deletion worker URL boundary (offline)',()=>{
  const runtime='postgresql://nexus_staging_runtime:fixture-one@127.0.0.1:5432/nexa_qa_bootstrap';
  const worker='postgresql://nexus_staging_deletion_worker:fixture-two@127.0.0.1:5432/nexa_qa_bootstrap';
  it('accepts a distinct matching endpoint and rejects misrouting',()=>{
    expect(validateDeletionTarget(runtime,worker)).toBe('nexus_staging_deletion_worker');
    for(const bad of [runtime,worker.replace('127.0.0.1','example.invalid'),worker.replace('nexa_qa_bootstrap','postgres'),worker.replace('fixture-two','fixture-one'),worker+'?options=unsafe']){
      expect(()=>validateDeletionTarget(runtime,bad)).toThrow();
    }
  });
});

suite('Gate 2.3D candidate real NestJS + Socket.IO with restricted runtime',()=>{
  let app:INestApplication|undefined;
  let db:DataSource;
  let moderationDb:DataSource;
  let redis:Redis|undefined;
  const redisClients:Redis[]=[];
  let origin:string;
  const clients:SocketIoWireClient[]=[];
  const mediaCleanup=jest.fn(async()=>0);
  const deliveredCodes = new Map<string,string>();
  const sendDeletionEmail = jest.fn(async(email:string,code:string,purpose:string)=>{ if(purpose !== 'account-deletion') throw new Error('Unexpected mail purpose'); deliveredCodes.set(email,code); });
  const uploadVerificationBuffer = jest.fn(async (_userId: string, kind: string) => 'qa-verification/' + kind);
  const analyzeVerification = jest.fn(async () => ({
    faceSimilarity: null, selfieFaceCount: null, idFrontFaceCount: null,
    selfieFaceConfidence: null, idFrontFaceConfidence: null, status: 'skipped', error: null,
  }));
  let challengeService:DeletionChallengeService;
  beforeAll(async()=>{
    // Dynamic import after the guarded fixture environment has been checked.
    const {AppModule}=await import('./app.module');
    redis=new Redis('redis://127.0.0.1:6379/15');
    redisClients.push(redis);
    // Track the real pub/sub duplicates too, even if a lifecycle hook fails.
    const duplicate=redis.duplicate.bind(redis);
    jest.spyOn(redis,'duplicate').mockImplementation((...args:Parameters<Redis['duplicate']>)=>{
      const client=duplicate(...args);
      redisClients.push(client);
      return client;
    });
    await redis.ping();
    // Use real recovery crypto with disposable-only configuration. Only mail
    // delivery is replaced; no provider credentials or network calls.
    if (process.env.SENDGRID_API_KEY !== 'disposable-mail-transport-disabled'
      || process.env.SENDGRID_FROM_EMAIL !== 'qa-recovery@example.invalid'
      || !/^[0-9a-f]{64}$/.test(process.env.PASSWORD_RESET_SECRET ?? '')) {
      throw new Error('Gate 2.3D requires isolated recovery fixture configuration');
    }
    const mailer = new PasswordResetMailer();
    jest.spyOn(mailer, 'send').mockImplementation((email, code, purpose) =>
      sendDeletionEmail(email, code, purpose ?? 'password-reset'));
    const moduleRef=await Test.createTestingModule({
      imports:[AppModule],
    })
      .overrideProvider(REDIS_CLIENT).useValue(redis)
      .overrideProvider(PasswordResetMailer).useValue(mailer)
      .overrideProvider(S3Service).useValue({
        deleteUserObjects: mediaCleanup, mediaReadUrl: jest.fn(async (url: string) => url),
        verificationReadUrl: jest.fn(async (key: string) => 'https://verification.example.invalid/' + key),
        uploadVerificationBuffer, deleteObjectsByKeys: jest.fn(async () => undefined),
      })
      .overrideProvider(RekognitionService).useValue({ analyzeVerification })
      .compile();
    challengeService=moduleRef.get(DeletionChallengeService);
    app=moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true}));
    await app.listen(0,'127.0.0.1');
    const address=(app.getHttpServer() as {address():AddressInfo|string|null}).address();
    if(!address||typeof address==='string')throw new Error('Expected loopback HTTP address');
    origin='http://127.0.0.1:'+address.port;
    db=moduleRef.get<DataSource>(getDataSourceToken());
    // Observe the actual application-managed pool; no test-only DI override.
    moderationDb=await moduleRef.get(PrivilegedDbConnections).moderation();
    expect(await moderationDb.query('SELECT current_user::text AS role, session_user::text AS login'))
      .toEqual([{ role: 'nexus_qa_moderation', login: 'nexus_qa_moderation' }]);
    expect((await db.query("SELECT current_database() AS db,current_user::text AS role,session_user::text AS login"))[0]).toEqual({db:'nexa_qa_bootstrap',role:'nexus_staging_runtime',login:'nexus_staging_runtime'});
  });
  afterAll(async()=>{
    try {
      await Promise.all(clients.map(client => client.close()));
    } finally {
      try { if(app)await app.close(); } finally {
        for(const client of redisClients)client.disconnect();
        if(db?.isInitialized)await db.destroy();
      }
      await sleep(50);
      // Aggregate resource types only: never URLs, credentials or user data.
      process.stdout.write('Gate 2.3D teardown resources: '+JSON.stringify(process.getActiveResourcesInfo().sort((left, right) => left < right ? -1 : left > right ? 1 : 0))+'\n');
    }
  });

  async function request<T>(method:string,path:string,status:number,token?:string,body?:object,localAddress:'127.0.0.1'|'127.0.0.2'='127.0.0.1'):Promise<T>{
    // Use an explicitly non-pooled local HTTP connection, so test-owned
    // keep-alive sockets cannot keep the Jest child alive after app.close().
    const payload=body?JSON.stringify(body):undefined;
    const response=await new Promise<{status:number;body:string}>((resolve,reject)=>{
      const req=httpRequest(origin+'/api/v1'+path,{method,agent:false,localAddress,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...(payload?{'content-length':Buffer.byteLength(payload)}:{})}},res=>{
        let text='';
        res.setEncoding('utf8');
        res.on('data',(chunk:string)=>{text+=chunk;});
        res.on('end',()=>resolve({status:res.statusCode??0,body:text}));
        res.on('error',reject);
      });
      req.on('error',reject);
      req.setTimeout(10000,()=>req.destroy(new Error('HTTP fixture request timed out')));
      req.end(payload);
    });
    expect({path,status:response.status}).toEqual({path,status});
    return (status===204?undefined:JSON.parse(response.body)) as T;
  }

  async function withFixtureAdmin(adminId: string, exercise: () => Promise<void>): Promise<void> {
    const previous = process.env.ADMIN_USER_IDS;
    process.env.ADMIN_USER_IDS = adminId;
    try {
      await exercise();
    } finally {
      if (previous === undefined) delete process.env.ADMIN_USER_IDS;
      else process.env.ADMIN_USER_IDS = previous;
    }
  }

  it('enforces the split moderation privileges on both disposable logins', async () => {
    const checks: Array<[DataSource, string]> = [
      [db, 'SELECT selfie_url FROM user_id_verifications'],
      [db, 'UPDATE user_id_verifications SET status = NULL WHERE false'],
      [db, 'SELECT reviewed_at FROM content_abuse_reports'],
      [db, 'UPDATE content_abuse_reports SET status = NULL WHERE false'],
      [db, 'UPDATE content_abuse_reports SET reviewed_by = NULL WHERE false'],
      [db, 'UPDATE users SET id_verified_at = NULL WHERE false'],
      [db, 'SET ROLE nexus_qa_moderation'],
      [moderationDb, 'SELECT password_hash FROM users'],
      [moderationDb, 'SELECT token_hash FROM refresh_tokens'],
      [moderationDb, 'UPDATE user_id_verifications SET selfie_url = NULL WHERE false'],
      [moderationDb, 'INSERT INTO content_abuse_reports(reason) VALUES (NULL)'],
      [moderationDb, 'DELETE FROM users WHERE false'],
      [moderationDb, 'SET ROLE nexus_staging_runtime'],
    ];
    for (const [source, sql] of checks) {
      await expect(source.query(sql)).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('denies all 29 removed C2 runtime privileges using the real runtime login', async () => {
    const removed = [
      ['user_id_verifications', 'SELECT', ['user_id', 'status', 'selfie_url', 'id_front_url', 'id_back_url', 'created_at', 'reviewed_by', 'reviewed_at', 'rejection_reason', 'face_similarity', 'selfie_face_count', 'id_front_face_count', 'selfie_face_confidence', 'id_front_face_confidence', 'rekognition_status', 'rekognition_error', 'rekognition_at']],
      ['user_id_verifications', 'UPDATE', ['status', 'reviewed_by', 'reviewed_at', 'rejection_reason']],
      ['content_abuse_reports', 'SELECT', ['id', 'created_at', 'reviewed_at']],
      ['content_abuse_reports', 'UPDATE', ['status', 'reviewed_by', 'reviewed_at', 'review_note']],
      ['users', 'UPDATE', ['id_verified_at']],
    ] as const;
    let checked = 0;
    for (const [table, privilege, columns] of removed) {
      for (const column of columns) {
        const [row] = await db.query<Array<{ allowed: boolean }>>(
          'SELECT has_column_privilege(current_user,$1,$2,$3) AS allowed',
          ['public.' + table, column, privilege],
        );
        expect(row?.allowed).toBe(false);
        const sql = privilege === 'SELECT'
          ? 'SELECT ' + column + ' FROM public.' + table + ' LIMIT 0'
          : 'UPDATE public.' + table + ' SET ' + column + '=NULL WHERE false';
        await expect(db.query(sql)).rejects.toMatchObject({code:'42501'});
        checked++;
      }
    }
    expect(checked).toBe(29);
  });

  it('retains all 24 public ID and report grants and the user status contract', async () => {
    const required = [
      ['user_id_verifications', 'SELECT', ['id']],
      ['user_id_verifications', 'INSERT', ['user_id', 'selfie_url', 'id_front_url', 'id_back_url', 'status', 'face_similarity', 'selfie_face_count', 'id_front_face_count', 'selfie_face_confidence', 'id_front_face_confidence', 'rekognition_status', 'rekognition_error', 'rekognition_at']],
      ['content_abuse_reports', 'SELECT', ['reporter_id', 'target_type', 'target_id', 'reason', 'status']],
      ['content_abuse_reports', 'INSERT', ['reporter_id', 'target_type', 'target_id', 'reason']],
      ['content_abuse_reports', 'UPDATE', ['reason']],
      ['users', 'SELECT', ['id_verified_at']],
      ['users', 'UPDATE', ['id_verification_status']],
    ] as const;
    let checked = 0;
    for (const [table, privilege, columns] of required) {
      for (const column of columns) {
        const [row] = await db.query<Array<{ allowed: boolean }>>(
          'SELECT has_column_privilege(current_user,$1,$2,$3) AS allowed',
          ['public.' + table, column, privilege],
        );
        expect(row?.allowed).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(26);
  });

  it('submits and moderates synthetic ID verification over HTTP with the restricted runtime', async () => {
    const path = '/verification/id';
    const account = await request<LoginResponse>('POST', '/auth/register', 201, undefined, {
      email: 'qa-' + randomUUID() + '@example.invalid',
      password: 'QaFixture-' + randomUUID(),
      displayName: 'QA Verification',
      dateOfBirth: '1990-01-01',
    });
    const token = account.tokens.accessToken;
    await request('GET', path + '/status', 401);
    expect(await request('POST', path + '/start', 201, token)).toEqual({ status: 'none' });

    const image = Buffer.from('synthetic verification fixture').toString('base64');
    const submission = {
      selfie: image, selfieContentType: 'image/jpeg',
      idFront: image, idFrontContentType: 'image/jpeg',
      idBack: image, idBackContentType: 'image/jpeg',
    };
    const result = await request<{ status: string; verificationId: string }>(
      'POST', path + '/submit', 201, token, submission,
    );
    expect(result).toEqual({ status: 'pending', verificationId: expect.any(String) });
    expect(await request('GET', path + '/status', 200, token)).toEqual({ status: 'pending', verifiedAt: null });
    await request('POST', path + '/submit', 400, token, submission);
    expect(uploadVerificationBuffer.mock.calls.map(([, kind]) => kind)).toEqual(['selfie', 'id-front', 'id-back']);
    expect(analyzeVerification).toHaveBeenCalledTimes(1);

    expect(await moderationDb.query(
      'SELECT user_id, status, id_back_url, reviewed_by, rekognition_status FROM user_id_verifications WHERE id=$1',
      [result.verificationId],
    )).toEqual([{
      user_id: account.user.id, status: 'pending', id_back_url: 'qa-verification/id-back',
      reviewed_by: null, rekognition_status: 'skipped',
    }]);

    const admin = await request<LoginResponse>('POST', '/auth/register', 201, undefined, {
      email: 'qa-' + randomUUID() + '@example.invalid',
      password: 'QaFixture-' + randomUUID(),
      displayName: 'QA Verification Reviewer',
      dateOfBirth: '1990-01-01',
    });
    const queue = '/admin/verifications/pending';
    const detail = queue + '/' + account.user.id;
    const decide = detail + '/decide';
    const approval = { decision: 'approved' };
    await withFixtureAdmin(admin.user.id, async () => {
      await request('GET', queue, 401);
      await request('GET', queue, 403, token);
      await request('GET', detail, 403, token);
      await request('POST', decide, 403, token, approval);

      const adminToken = admin.tokens.accessToken;
      const configured = process.env.MODERATION_DATABASE_URL!;
      try {
        for (const bad of [undefined, process.env.DATABASE_URL!, process.env.ANALYTICS_PRIVACY_DATABASE_URL!]) {
          if (bad === undefined) delete process.env.MODERATION_DATABASE_URL;
          else process.env.MODERATION_DATABASE_URL = bad;
          for (const [method,route,body] of [['GET',queue,undefined],['GET',detail,undefined],['POST',decide,approval]] as const) {
            expect(await request<{code:string}>(method,route,503,adminToken,body)).toMatchObject({code:'privileged.database_unavailable'});
          }
          expect(await request('GET',path+'/status',200,token)).toEqual({status:'pending',verifiedAt:null});
        }
      } finally {process.env.MODERATION_DATABASE_URL=configured;}
      expect(await moderationDb.query('SELECT status,reviewed_by FROM user_id_verifications WHERE id=$1',[result.verificationId]))
        .toEqual([{status:'pending',reviewed_by:null}]);
      const pending = await request<{ items: Array<{ id: string }> }>('GET', queue, 200, adminToken);
      expect(pending.items).toContainEqual(expect.objectContaining({ id: result.verificationId, userId: account.user.id }));
      expect(await request('GET', detail, 200, adminToken)).toMatchObject({
        id: result.verificationId, status: 'pending', reviewedBy: null,
        selfieUrl: 'https://verification.example.invalid/qa-verification/selfie',
      });

      const approved = { status: 'verified', verificationId: result.verificationId };
      expect(await request('POST', decide, 201, adminToken, approval)).toEqual(approved);
      try {
        delete process.env.MODERATION_DATABASE_URL;
        expect(await request<{code:string}>('POST',decide,503,adminToken,approval)).toMatchObject({code:'privileged.database_unavailable'});
      } finally {process.env.MODERATION_DATABASE_URL=configured;}
      expect(await request('POST', decide, 201, adminToken, approval)).toEqual(approved);
      await request('POST', decide, 409, adminToken, { decision: 'rejected', reason: 'Fixture conflict' });
      expect(await request('GET', detail, 200, adminToken)).toMatchObject({
        status: 'verified', reviewedBy: admin.user.id, reviewedAt: expect.any(String), rejectionReason: null,
      });
    });
    expect(await request('GET', path + '/status', 200, token)).toEqual({
      status: 'verified', verifiedAt: expect.any(String),
    });
  });


  it('uses the real moderation pool for admin reports and hide, never runtime fallback', async()=>{
    // Independent loopback client for the moderation fixture; keep the real
    // registration throttle and the existing account-flow client's budget.
    const password='QaFixture-'+randomUUID();
    const a=await request<LoginResponse>('POST','/auth/register',201,undefined,{email:'qa-'+randomUUID()+'@example.invalid',password,displayName:'QA Event Moderator',dateOfBirth:'1990-01-01'},'127.0.0.2');
    const b=await request<LoginResponse>('POST','/auth/register',201,undefined,{email:'qa-'+randomUUID()+'@example.invalid',password,displayName:'QA Review Author',dateOfBirth:'1990-01-01'},'127.0.0.2');
    const at=a.tokens.accessToken,bt=b.tokens.accessToken;
    const event=await request<{id:string}>('POST','/events',201,at,{title:'QA moderation event',startsAt:new Date(Date.now()+3600000).toISOString(),location:{lat:43.2,lng:27.9}});
    const [review]=await db.query<Array<{id:string}>>("INSERT INTO event_reviews(event_id,user_id,rating,tags,comment) VALUES($1,$2,4,ARRAY['welcoming'],'QA') RETURNING id",[event.id,b.user.id]);
    expect(review).toBeDefined();
    await db.query("INSERT INTO event_review_reports(review_id,reporter_id,reason) VALUES($1,$2,'spam')",[review!.id,a.user.id]);
    const queue='/admin/event-reviews/reports';
    const hide='/admin/event-reviews/'+event.id+'/'+review!.id+'/hide';
    const raw=process.env.MODERATION_DATABASE_URL!;
    await withFixtureAdmin(a.user.id,async()=>{
      await request('GET',queue,401);
      await request('GET',queue,403,bt);
      await request('POST',hide,403,bt);
      try {
        delete process.env.MODERATION_DATABASE_URL;
        expect(await request<{code:string}>('GET',queue,503,at)).toMatchObject({code:'privileged.database_unavailable'});
        process.env.MODERATION_DATABASE_URL=process.env.DATABASE_URL!;
        expect(await request<{code:string}>('POST',hide,503,at)).toMatchObject({code:'privileged.database_unavailable'});
      } finally {process.env.MODERATION_DATABASE_URL=raw;}
      expect((await request<{items:Array<{reviewId:string}>}>('GET',queue,200,at)).items).toContainEqual(expect.objectContaining({reviewId:review!.id}));
      const pools=app!.get(PrivilegedDbConnections);
      const moderator=await pools.moderation();
      expect(await moderator.query('SELECT session_user::text AS login,current_user::text AS role')).toEqual([{login:'nexus_qa_moderation',role:'nexus_qa_moderation'}]);
      await expect(db.query('UPDATE event_reviews SET hidden_at=now() WHERE id=$1',[review!.id])).rejects.toMatchObject({code:'42501'});
      expect(await request('POST',hide,201,at)).toEqual({hidden:true});
      const [hidden]=await moderator.query<Array<{hidden_at:Date|null}>>('SELECT hidden_at FROM event_reviews WHERE id=$1',[review!.id]);
      expect(hidden?.hidden_at).toBeInstanceOf(Date);
      // A cached connection must not bypass a newly missing configuration.
      try {
        delete process.env.MODERATION_DATABASE_URL;
        await request('GET',queue,503,at);
      } finally {process.env.MODERATION_DATABASE_URL=raw;}
      expect((await request<{items:Array<{reviewId:string}>}>('GET',queue,200,at)).items).not.toContainEqual(expect.objectContaining({reviewId:review!.id}));
    });
  });

  it('routes actual analytics retention and queue processing through the independent pool',async()=>{
    const privacy=app!.get(PostHogPrivacyService);
    const pools=app!.get(PrivilegedDbConnections);
    const raw=process.env.ANALYTICS_PRIVACY_DATABASE_URL!;
    const cutoff=new Date('2000-01-01T00:00:00Z');
    try {
      delete process.env.ANALYTICS_PRIVACY_DATABASE_URL;
      await expect(privacy.enqueueRetentionDeletion(cutoff)).rejects.toMatchObject({response:{code:'privileged.database_unavailable'}});
      process.env.ANALYTICS_PRIVACY_DATABASE_URL=process.env.DATABASE_URL!;
      await expect(privacy.enqueueRetentionDeletion(cutoff)).rejects.toMatchObject({response:{code:'privileged.database_unavailable'}});
    } finally {process.env.ANALYTICS_PRIVACY_DATABASE_URL=raw;}
    await privacy.enqueueRetentionDeletion(cutoff);
    const worker=await pools.analytics();
    expect(await worker.query('SELECT session_user::text AS login,current_user::text AS role')).toEqual([{login:'nexus_qa_analytics_privacy',role:'nexus_qa_analytics_privacy'}]);
    expect(await worker.query("SELECT status FROM analytics_external_deletion_requests WHERE kind='retention' AND cutoff_at=$1",[cutoff.toISOString()])).toEqual([{status:'queued'}]);
    await expect(db.query('SELECT id FROM analytics_external_deletion_requests')).rejects.toMatchObject({code:'42501'});
    const subject='a'.repeat(64);
    await privacy.enqueueSubjectDeletion(subject);
    expect(await worker.query("SELECT status FROM analytics_external_deletion_requests WHERE subject_hash=$1",[subject])).toEqual([{status:'queued'}]);
    const keys=['POSTHOG_PRIVACY_ENABLED','POSTHOG_DELETION_QUERY_VERIFIED','POSTHOG_PERSONAL_API_KEY','POSTHOG_PROJECT_ID','POSTHOG_APP_HOST'] as const;
    const previous=keys.map(key=>process.env[key]);
    const providerId=randomUUID();
    const fake=jest.spyOn(globalThis,'fetch').mockImplementation(async (input,init)=>{
      expect(String(input)).toMatch(/^https:\/\/posthog\.example\.invalid\/api\/projects\/123\/data_deletion_requests\//);
      return new Response(JSON.stringify(init?.method==='POST'?{id:providerId}:String(input).includes('?')?{results:[]}:{id:providerId,status:'completed'}),{status:200});
    });
    try {
      process.env.POSTHOG_PRIVACY_ENABLED='true';
      process.env.POSTHOG_DELETION_QUERY_VERIFIED='true';
      process.env.POSTHOG_PERSONAL_API_KEY='fixture-only-no-provider-credential';
      process.env.POSTHOG_PROJECT_ID='123';
      process.env.POSTHOG_APP_HOST='https://posthog.example.invalid';
      await privacy.processPending(50);
      expect(await worker.query("SELECT status,provider_request_id,attempts FROM analytics_external_deletion_requests WHERE kind='retention' AND cutoff_at=$1",[cutoff.toISOString()])).toEqual([{status:'submitted',provider_request_id:providerId,attempts:1}]);
      await privacy.processPending(50);
      expect(await worker.query("SELECT status FROM analytics_external_deletion_requests WHERE kind='retention' AND cutoff_at=$1",[cutoff.toISOString()])).toEqual([{status:'completed'}]);
      expect(fake).toHaveBeenCalled();
      try {
        delete process.env.ANALYTICS_PRIVACY_DATABASE_URL;
        await expect(privacy.processPending()).rejects.toMatchObject({response:{code:'privileged.database_unavailable'}});
      } finally {process.env.ANALYTICS_PRIVACY_DATABASE_URL=raw;}
    } finally {
      fake.mockRestore();
      keys.forEach((key,i)=>{const value=previous[i];if(value===undefined)delete process.env[key];else process.env[key]=value;});
    }
  });

  it('registers, logs in, discovers, chats, RSVPs, trades, blocks and deletes via the worker',async()=>{
    const password='QaFixture-'+randomUUID();
    const emailA='qa-'+randomUUID()+'@example.invalid',emailB='qa-'+randomUUID()+'@example.invalid';
    const a=await request<LoginResponse>('POST','/auth/register',201,undefined,{email:emailA,password,displayName:'QA Alpha',dateOfBirth:'1990-01-01'});
    const b=await request<LoginResponse>('POST','/auth/register',201,undefined,{email:emailB,password,displayName:'QA Beta',dateOfBirth:'1990-01-01'});
    const outsider=await request<LoginResponse>('POST','/auth/register',201,undefined,{email:'qa-'+randomUUID()+'@example.invalid',password,displayName:'QA Outsider',dateOfBirth:'1990-01-01'});
    const login=await request<LoginResponse>('POST','/auth/login',200,undefined,{email:emailA,password});
    expect(login.user.id).toBe(a.user.id);
    const at=login.tokens.accessToken,bt=b.tokens.accessToken,ct=outsider.tokens.accessToken;
    await request('GET','/worlds',401);
    const worlds=await request<WorldDefinition[]>('GET','/worlds',200,at);
    expect(worlds.map(w=>w.id)).toEqual(['nexus','noir','profiler','pathfinder','nocturne','diplomat','architect','bazaar','vanguard','sanctuary']);
    for(const world of worlds){
      expect(await request<WorldDefinition>('GET','/worlds/'+world.id+'/config',200,at)).toEqual(world);
      expect(world.status).toBe(world.id==='nexus'?'available':'preview');
    }
    await request('GET','/worlds/unknown/config',404,at);
    const location={lat:43.2,lng:27.9};
    const event=await request<{id:string}>('POST','/events',201,at,{title:'QA event',startsAt:new Date(Date.now()+3600000).toISOString(),location});
    await request('PUT','/events/'+event.id+'/rsvp',200,bt,{status:'going'});
    const listing=await request<{id:string}>('POST','/marketplace',201,at,{title:'QA listing',priceCents:100,currency:'EUR',category:'other',marketplaceKind:'for_sale',location});
    const browse={location,marketplaceKind:'for_sale'};
    expect((await request<Array<{id:string}>>('POST','/marketplace/browse',200,bt,browse)).map(x=>x.id)).toContain(listing.id);
    const viewport={sw:{lat:43.17,lng:27.87},ne:{lat:43.23,lng:27.93}};
    const discovery={viewport,zoom:16,kinds:['event','listing']};
    const visible=await request<DiscoveryResponse>('POST','/discovery/nearby',200,bt,discovery);
    expect(visible.points.filter(p=>p.kind!=='cluster').map(p=>p.id)).toEqual(expect.arrayContaining([event.id,listing.id]));
    // Seed a matched DM as a setup fixture; opening and sending use real endpoints.
    const [dm]=await db.query<Array<{id:string}>>("INSERT INTO conversations(participant_ids,status,initiated_by) VALUES($1::uuid[],'accepted',$2) RETURNING id",[[a.user.id,b.user.id].sort((left, right) => left < right ? -1 : left > right ? 1 : 0),a.user.id]);
    expect(dm?.id).toBeTruthy();
    expect((await request<{conversationId:string}>('POST','/conversations',201,at,{targetUserId:b.user.id})).conversationId).toBe(dm!.id);
    const socketUrl=origin.replace('http:','ws:')+'/socket.io/?EIO=4&transport=websocket';
    const first=new SocketIoWireClient(socketUrl),second=new SocketIoWireClient(socketUrl),third=new SocketIoWireClient(socketUrl);
    clients.push(first,second,third);
    await Promise.all([first.connect(at),second.connect(bt),third.connect(ct)]);
    const payload={conversationId:dm!.id};
    expect((await first.emitWithAck<AckResult<unknown>>('conversation:join',payload)).ok).toBe(true);
    expect((await second.emitWithAck<AckResult<unknown>>('conversation:join',payload)).ok).toBe(true);
    expect((await third.emitWithAck<AckResult<unknown>>('conversation:join',payload)).ok).toBe(false);
    expect((await first.emitWithAck<AckResult<unknown>>('chat:send',{...payload,body:'QA real message',clientMessageId:randomUUID()})).ok).toBe(true);
    const history=await request<unknown>('GET','/conversations/'+dm!.id+'/messages',200,bt);
    expect(JSON.stringify(history)).toContain('QA real message');
    await request('POST','/blocks/'+a.user.id,201,bt);
    expect((await second.emitWithAck<AckResult<unknown>>('conversation:join',payload)).ok).toBe(false);
    expect((await first.emitWithAck<AckResult<unknown>>('chat:send',{...payload,body:'Must not persist',clientMessageId:randomUUID()})).ok).toBe(false);
    expect((await db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id=$1 AND body='Must not persist'",[dm!.id]))[0].n).toBe(0);
    expect((await request<Array<{id:string}>>('POST','/marketplace/browse',200,bt,browse)).map(x=>x.id)).not.toContain(listing.id);
    await request('DELETE','/blocks/'+a.user.id,200,bt);
    await Promise.all(clients.map(client => client.close()));
    // Regression fixtures: both previously blocking NO ACTION foreign keys.
    const [linkedWave]=await db.query<Array<{id:string}>>("INSERT INTO waves(from_user_id,to_user_id,conversation_id) VALUES($1,$2,$3) RETURNING id",[a.user.id,b.user.id,dm!.id]);
    expect(linkedWave).toBeDefined();
    const [verification]=await db.query<Array<{id:string}>>("INSERT INTO user_id_verifications(user_id,selfie_url,id_front_url,status) VALUES($1,'qa-fixture','qa-fixture','verified') RETURNING id",[b.user.id]);
    await moderationDb.query('UPDATE user_id_verifications SET reviewed_by=$2 WHERE id=$1',[verification!.id,a.user.id]);

    const reportTarget = {targetType:'user',targetId:a.user.id};
    await request('POST','/reports',201,bt,{...reportTarget,reason:'harassment'});
    await request('POST','/reports',201,bt,{...reportTarget,reason:'child_safety'});
    await withFixtureAdmin(outsider.user.id, async () => {
      const queue = '/admin/content-reports';
      await request('GET', queue, 401);
      await request('GET', queue, 403, bt);
      const configured = process.env.MODERATION_DATABASE_URL!;
      try {
        delete process.env.MODERATION_DATABASE_URL;
        // Public submission still works while the privileged pool is unavailable.
        expect(await request('POST','/reports',201,bt,{...reportTarget,reason:'child_safety'})).toEqual({reported:true});
        expect(await request<{code:string}>('GET',queue,503,ct)).toMatchObject({code:'privileged.database_unavailable'});
      } finally {process.env.MODERATION_DATABASE_URL=configured;}
      const {items} = await request<AdminContentReportPage>('GET', queue, 200, ct);
      const report = items.find(item => item.reporterId === b.user.id && item.targetId === a.user.id);
      expect(report?.reason).toBe('child_safety');
      const decide = queue + '/' + report!.id + '/decide';
      const review = {decision:'review',note:'Disposable review'};
      await request('POST', decide, 403, bt, review);
      for (const bad of [undefined,process.env.DATABASE_URL!,process.env.ANALYTICS_PRIVACY_DATABASE_URL!]) {
        try {
          if (bad===undefined) delete process.env.MODERATION_DATABASE_URL;
          else process.env.MODERATION_DATABASE_URL=bad;
          expect(await request<{code:string}>('GET',queue,503,ct)).toMatchObject({code:'privileged.database_unavailable'});
          expect(await request<{code:string}>('POST',decide,503,ct,review)).toMatchObject({code:'privileged.database_unavailable'});
        } finally {process.env.MODERATION_DATABASE_URL=configured;}
      }
      expect(await moderationDb.query('SELECT status,reviewed_at FROM content_abuse_reports WHERE id=$1',[report!.id]))
        .toEqual([{status:'open',reviewed_at:null}]);
      expect(await request('POST', decide, 201, ct, review)).toEqual({status:'reviewed'});
      expect(await moderationDb.query('SELECT status,reviewed_at FROM content_abuse_reports WHERE id=$1',[report!.id]))
        .toEqual([{status:'reviewed',reviewed_at:expect.any(Date)}]);
      await request('POST',decide,409,ct,review);
      // An already-reviewed report must not be changed by later escalation.
      const completedTarget = {targetType:'user',targetId:outsider.user.id};
      await request('POST','/reports',201,bt,{...completedTarget,reason:'harassment'});
      const completedQueue = await request<AdminContentReportPage>('GET',queue,200,ct);
      const completed = completedQueue.items.find(item=>item.reporterId===b.user.id && item.targetId===outsider.user.id);
      expect(completed).toBeDefined();
      await request('POST',queue+'/'+completed!.id+'/decide',201,ct,review);
      const completedState = () => moderationDb.query(
        'SELECT reason,status,reviewed_at FROM content_abuse_reports WHERE id=$1',[completed!.id],
      );
      const beforeEscalation = await completedState();
      expect(beforeEscalation).toEqual([{reason:'harassment',status:'reviewed',reviewed_at:expect.any(Date)}]);
      await request('POST','/reports',201,bt,{...completedTarget,reason:'child_safety'});
      expect(await completedState()).toEqual(beforeEscalation);
    });
    // Chat records analytics asynchronously using the real HMAC subject.
    // Wait for that specific event and reuse the canonical subject, not a
    // competing synthetic primary key. Also exercise the actual ingest API.
    const expectedHash=createHmac('sha256',process.env.ANALYTICS_HMAC_KEY!).update(a.user.id).digest('hex');
    let chatAnalytics=false;
    for(let attempt=0;attempt<50;attempt++){
      const [row]=await db.query<Array<{subject_hash:string;has_chat:boolean}>>(
        "SELECT s.subject_hash, EXISTS(SELECT 1 FROM analytics_events e WHERE e.subject_hash=s.subject_hash AND e.event_name='chat.message_sent') AS has_chat FROM analytics_subjects s WHERE s.user_id=$1",[a.user.id]);
      if(row){
        expect(row.subject_hash).toBe(expectedHash);
        if(row.has_chat){chatAnalytics=true;break;}
      }
      await sleep(40);
    }
    expect(chatAnalytics).toBe(true);
    await request('POST','/analytics/events',204,at,{event:'app.session_started',properties:{path:'map'}});
    const hash=expectedHash;
    expect((await db.query("SELECT id FROM analytics_events WHERE subject_hash=$1 AND event_name='app.session_started'",[hash])).length).toBeGreaterThan(0);
    await expect(db.query('DELETE FROM users WHERE false')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('DELETE FROM conversations WHERE false')).rejects.toMatchObject({code:'42501'});
    await request('DELETE','/users/me',401,at,{confirm:'DELETE',password:'incorrect'});
    expect(mediaCleanup).not.toHaveBeenCalled();
    const workerUrl = process.env.ACCOUNT_DELETION_DATABASE_URL!;
    try {
      delete process.env.ACCOUNT_DELETION_DATABASE_URL;
      expect(await request<{code:string}>('DELETE','/users/me',503,at,{confirm:'DELETE',password}))
        .toMatchObject({code:'account.deletion_unavailable'});
      process.env.ACCOUNT_DELETION_DATABASE_URL = process.env.DATABASE_URL!;
      expect(await request<{code:string}>('DELETE','/users/me',503,at,{confirm:'DELETE',password}))
        .toMatchObject({code:'account.deletion_unavailable'});
    } finally {
      process.env.ACCOUNT_DELETION_DATABASE_URL = workerUrl;
    }
    expect(mediaCleanup).not.toHaveBeenCalled();
    await request('GET','/worlds',200,at);
    expect(await db.query('SELECT id FROM conversations WHERE id=$1',[dm!.id])).toEqual([{id:dm!.id}]);
    expect(await moderationDb.query('SELECT reviewed_by FROM user_id_verifications WHERE id=$1',[verification!.id]))
      .toEqual([{reviewed_by:a.user.id}]);
    const [group]=await db.query<Array<{id:string}>>("INSERT INTO conversations(participant_ids,status,kind,title,created_by) VALUES(ARRAY[]::uuid[],'accepted','group','QA deletion group',$1) RETURNING id",[a.user.id]);
    expect(group).toBeDefined();
    await db.query("INSERT INTO conversation_members(conversation_id,user_id,role) VALUES($1,$2,'owner'),($1,$3,'admin'),($1,$4,'member')",[group!.id,a.user.id,b.user.id,outsider.user.id]);
    await db.query("UPDATE users SET display_name='QA Rollback Fault' WHERE id=$1",[a.user.id]);
    expect(await request<{code:string}>('DELETE','/users/me',500,at,{confirm:'DELETE',password}))
      .toMatchObject({code:'account.deletion_uncertain'});
    expect(mediaCleanup).not.toHaveBeenCalled();
    expect(await db.query('SELECT id FROM users WHERE id=$1',[a.user.id])).toEqual([{id:a.user.id}]);
    expect(await db.query('SELECT id FROM conversations WHERE id=$1',[dm!.id])).toEqual([{id:dm!.id}]);
    expect(await db.query('SELECT conversation_id FROM waves WHERE id=$1',[linkedWave!.id])).toEqual([{conversation_id:dm!.id}]);
    expect(await db.query('SELECT user_id,role FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[group!.id,a.user.id])).toEqual([{user_id:a.user.id,role:'owner'}]);
    expect(await db.query('SELECT user_id,role FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[group!.id,b.user.id])).toEqual([{user_id:b.user.id,role:'admin'}]);
    expect(await moderationDb.query('SELECT reviewed_by FROM user_id_verifications WHERE id=$1',[verification!.id])).toEqual([{reviewed_by:a.user.id}]);
    expect(await db.query('SELECT user_id FROM analytics_subjects WHERE user_id=$1',[a.user.id])).toHaveLength(1);
    await request('GET','/worlds',200,at);
    const observer = new DataSource({type:'postgres',url:process.env.QA_CLEANUP_OBSERVER_URL,entities:[],synchronize:false});
    try {
      await observer.initialize();
      expect(await observer.query("SELECT session_user::text AS login,current_user::text AS role,current_database() AS db"))
        .toEqual([{login:'nexus_qa_cleanup_observer',role:'nexus_qa_cleanup_observer',db:'nexa_qa_bootstrap'}]);
      expect(await observer.query('SELECT user_id,status FROM public.account_cleanup_outbox WHERE user_id=$1',[a.user.id])).toEqual([]);
      await expect(observer.query("UPDATE public.account_cleanup_outbox SET status='failed' WHERE false")).rejects.toMatchObject({code:'42501'});
      await expect(db.query('SELECT user_id FROM public.account_cleanup_outbox')).rejects.toMatchObject({code:'42501'});
      process.stdout.write('Intermediate queue rollback verified before retry\n');
    } finally {
      if(observer.isInitialized) await observer.destroy();
    }
    await db.query("UPDATE users SET display_name='QA Alpha' WHERE id=$1",[a.user.id]);
    await request('DELETE','/users/me',204,at,{confirm:'DELETE',password});
    expect(await db.query('SELECT kind,participant_ids,created_by FROM conversations WHERE id=$1',[group!.id])).toEqual([{kind:'group',participant_ids:[],created_by:null}]);
    expect(await db.query('SELECT user_id,role FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[group!.id,b.user.id])).toEqual([{user_id:b.user.id,role:'owner'}]);
    expect(await db.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1 AND user_id=$2',[group!.id,a.user.id])).toEqual([]);

    expect(mediaCleanup).toHaveBeenCalledTimes(1);
    expect(mediaCleanup).toHaveBeenCalledWith(a.user.id);
    expect(await db.query('SELECT id FROM users WHERE id=$1',[a.user.id])).toHaveLength(0);
    expect(await db.query('SELECT id FROM users WHERE id=$1',[b.user.id])).toHaveLength(1);
    expect(await db.query('SELECT id FROM conversations WHERE id=$1',[dm!.id])).toHaveLength(0);
    expect(await db.query('SELECT id FROM waves WHERE id=$1',[linkedWave!.id])).toHaveLength(0);
    expect((await moderationDb.query('SELECT reviewed_by,status FROM user_id_verifications WHERE id=$1',[verification!.id]))[0]).toEqual({reviewed_by:null,status:'verified'});
    expect(await db.query('SELECT id FROM analytics_events WHERE subject_hash=$1',[hash])).toHaveLength(0);
    expect(await db.query('SELECT user_id FROM analytics_subjects WHERE user_id=$1',[a.user.id])).toHaveLength(0);
    await request('GET','/worlds',401,at);
  });

  async function passwordlessFixture(verified = true) {
    const email = 'qa-' + randomUUID() + '@example.invalid';
    const [account] = await db.query<Array<{ id: string; auth_version: number }>>(
      `INSERT INTO users (email, display_name, visibility, date_of_birth, email_verified_at)
       VALUES ($1, 'QA Email Fixture', 'private', '1990-01-01', CASE WHEN $2::boolean THEN now() END)
       RETURNING id, auth_version`,
      [email, verified],
    );
    if (!account) throw new Error('Expected a disposable passwordless account');
    const token = new JwtService().sign(
      { sub: account.id, email, auth_version: account.auth_version },
      { secret: process.env.JWT_SECRET!, expiresIn: '10m' },
    );
    return { ...account, email, token };
  }

  it.each(['wave-first', 'deletion-first'] as const)('INF-09C.7 serializes linked-wave references: %s', async (order) => {
    const departing = await passwordlessFixture();
    const peer = await passwordlessFixture();
    const third = await passwordlessFixture();
    const [dm] = await db.query<Array<{id:string}>>(
      "INSERT INTO conversations(participant_ids,status,kind) VALUES(ARRAY[$1,$2]::uuid[],'accepted','dm') RETURNING id",
      [departing.id,peer.id]);
    const configuration={raw:process.env.ACCOUNT_DELETION_DATABASE_URL!,strict:true,nodeEnv:'test',ca:process.env.DATABASE_SSL_CA_PEM,tlsOverride:undefined};
    const worker = new DataSource({type:'postgres',...resolveWorkerPostgresConnection(configuration),entities:[],synchronize:false,extra:{max:1}});
    const observer = new DataSource({type:'postgres',url:process.env.QA_CLEANUP_OBSERVER_URL,entities:[],synchronize:false});
    const writer = db.createQueryRunner();
    const blocker = db.createQueryRunner();
    const pending: Promise<unknown>[] = [];
    const waitBlocked = async (pid:number, by:number) => {
      for(let attempt=0;attempt<100;attempt++){
        const [row]=await observer.query<Array<{blocked:boolean}>>('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS blocked',[pid,by]);
        if(row?.blocked)return;
        await sleep(20);
      }
      throw new Error('Expected PostgreSQL blocking relationship was not observed');
    };
    try {
      await worker.initialize();
      await observer.initialize();
      await writer.connect();
      await blocker.connect();
      const [w]=await worker.query<Array<{pid:number}>>('SELECT pg_backend_pid() AS pid');
      const [a]=await writer.query('SELECT pg_backend_pid() AS pid') as Array<{pid:number}>;
      const [b]=await blocker.query('SELECT pg_backend_pid() AS pid') as Array<{pid:number}>;
      expect(new Set([w!.pid,a!.pid,b!.pid]).size).toBe(3);
      await worker.query("SET statement_timeout='10s'");
      await writer.query("SET statement_timeout='10s'");
      await blocker.query("SET statement_timeout='10s'");
      const snapshot={password_hash:null,auth_version:departing.auth_version};
      const invoke=()=>executeDeletionCapability(worker,departing.id,snapshot,async runner=>{
        await assertWorkerSessionTls(runner,configuration);
        expect(await runner.query('SELECT pg_backend_pid() AS pid,session_user::text AS login,current_user::text AS effective,current_database() AS db'))
          .toEqual([{pid:w!.pid,login:'nexus_staging_deletion_worker',effective:'nexus_staging_deletion_worker',db:'nexa_qa_bootstrap'}]);
      });
      if(order==='wave-first'){
        await db.query("UPDATE users SET display_name='QA Rollback Fault' WHERE id=$1",[departing.id]);
      }
      const insert=()=>writer.query('INSERT INTO waves(from_user_id,to_user_id,conversation_id) VALUES($1,$2,$3)',[peer.id,third.id,dm!.id]);
      if(order==='wave-first'){
        await writer.startTransaction();
        await insert();
        const deletion=invoke();
        pending.push(deletion); void deletion.catch(()=>undefined);
        await waitBlocked(w!.pid,a!.pid);
        await writer.commitTransaction();
        await expect(deletion).rejects.toMatchObject({response:{code:'account.deletion_uncertain'}});
        expect(await db.query('SELECT id FROM users WHERE id=$1',[departing.id])).toEqual([{id:departing.id}]);
        expect(await db.query('SELECT id FROM conversations WHERE id=$1',[dm!.id])).toEqual([{id:dm!.id}]);
        expect(await db.query('SELECT conversation_id FROM waves WHERE conversation_id=$1',[dm!.id])).toEqual([{conversation_id:dm!.id}]);
        expect(await observer.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[departing.id])).toEqual([]);
        await db.query("UPDATE users SET display_name='QA Email Fixture' WHERE id=$1",[departing.id]);
        await invoke();
      } else {
        const [wave]=await db.query<Array<{id:string}>>('INSERT INTO waves(from_user_id,to_user_id,conversation_id) VALUES($1,$2,$3) RETURNING id',[peer.id,third.id,dm!.id]);
        await blocker.startTransaction();
        await blocker.query('UPDATE waves SET conversation_id=conversation_id WHERE id=$1',[wave!.id]);
        const deletion=invoke();
        pending.push(deletion); void deletion.catch(()=>undefined);
        await waitBlocked(w!.pid,b!.pid);
        // Use the opposite pair to avoid a duplicate-wave constraint masking the FK race.
        const late=writer.query('INSERT INTO waves(from_user_id,to_user_id,conversation_id) VALUES($1,$2,$3)',[third.id,peer.id,dm!.id]);
        pending.push(late); void late.catch(()=>undefined);
        await waitBlocked(a!.pid,w!.pid);
        await blocker.commitTransaction();
        await deletion;
        await expect(late).rejects.toMatchObject({code:'23503'});
      }
      expect(await db.query('SELECT id FROM conversations WHERE id=$1',[dm!.id])).toEqual([]);
      expect(await db.query('SELECT id FROM waves WHERE conversation_id=$1',[dm!.id])).toEqual([]);
      expect(await db.query('SELECT id FROM users WHERE id=$1',[departing.id])).toEqual([]);
      expect(await observer.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[departing.id])).toEqual([{user_id:departing.id}]);
    } finally {
      if(writer.isTransactionActive)await writer.rollbackTransaction();
      if(blocker.isTransactionActive)await blocker.rollbackTransaction();
      await Promise.allSettled(pending);
      await writer.query('RESET statement_timeout').finally(()=>writer.release());
      await blocker.query('RESET statement_timeout').finally(()=>blocker.release());
      if(worker.isInitialized)await worker.destroy();
      if(observer.isInitialized)await observer.destroy();
    }
  });

  it('rejects stale realtime credentials and evicts idle sockets after a real restricted-runtime epoch change', async () => {
    const account = await passwordlessFixture();
    const socketUrl = origin.replace('http:', 'ws:') + '/socket.io/?EIO=4&transport=websocket';
    const old = new SocketIoWireClient(socketUrl);
    const staleReconnect = new SocketIoWireClient(socketUrl);
    const current = new SocketIoWireClient(socketUrl);
    const gateway = app!.get(RealtimeGateway);
    const room = `user:${account.id}`;
    try {
      await old.connect(account.token);
      expect(await gateway.server.local.in(room).fetchSockets()).toHaveLength(1);
      await db.query('UPDATE users SET auth_version=auth_version+1 WHERE id=$1', [account.id]);
      await expect(staleReconnect.connect(account.token)).rejects.toThrow('namespace connect failed');
      await gateway.sweepSessionSockets();
      expect(await gateway.server.local.in(room).fetchSockets()).toHaveLength(0);
      const newToken = new JwtService().sign(
        { sub: account.id, email: account.email, auth_version: account.auth_version + 1 },
        { secret: process.env.JWT_SECRET!, expiresIn: '10m' },
      );
      await current.connect(newToken);
      await gateway.sweepSessionSockets();
      expect(await gateway.server.local.in(room).fetchSockets()).toHaveLength(1);
    } finally {
      await Promise.all([old, staleReconnect, current].map(client => client.close()));
    }
  });


  function fixtureCode(email: string): string {
    const code = deliveredCodes.get(email);
    if (!code) throw new Error('Expected a code in the in-memory mailer');
    return code;
  }

  function challengeKey(id: string, suffix: 'challenge' | 'cooldown' | 'rate'): string {
    return 'account:delete:{' + id + '}:' + suffix;
  }

  async function expectTtl(key: string, seconds: number): Promise<void> {
    const ttl = await redis!.pttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(seconds * 1000);
  }

  it('requires verified email and deletes a passwordless account exactly once over HTTP', async () => {
    const account = await passwordlessFixture();
    const unverified = await passwordlessFixture(false);
    const issuePath = '/users/me/deletion-challenge';
    await request('POST', issuePath, 401, unverified.token);
    expect(deliveredCodes.has(unverified.email)).toBe(false);
    await request('DELETE', '/users/me', 401, account.token, { confirm: 'DELETE' });

    const issued = await request<IssueDeletionChallengeResponse>('POST', issuePath, 201, account.token);
    expect(issued).toEqual({ challengeId: expect.any(String), expiresIn: 300 });
    const body: DeleteAccountRequest = {
      confirm: 'DELETE',
      challengeId: issued.challengeId,
      deletionCode: fixtureCode(account.email),
    };
    await request('DELETE', '/users/me', 400, account.token, { ...body, deletionCode: 'invalid' });
    await request('DELETE', '/users/me', 204, account.token, body);
    await request('DELETE', '/users/me', 401, account.token, body);
    expect(await db.query('SELECT id FROM users WHERE id=$1', [account.id])).toEqual([]);
  });

  it('rejects expired email challenges and enforces the cooldown and issuance window', async () => {
    const account = await passwordlessFixture();
    const { id, email, auth_version: epoch } = account;
    const first = await challengeService.issue(id);
    const firstCode = fixtureCode(email);
    const key = challengeKey(id, 'challenge');
    const cooldown = challengeKey(id, 'cooldown');
    const rate = challengeKey(id, 'rate');
    await expectTtl(key, first.expiresIn);
    await expectTtl(cooldown, 60);
    await expectTtl(rate, 3600);
    await expect(challengeService.issue(id)).rejects.toMatchObject({ status: 429 });

    // Expire only this fixture's keys through Redis to exercise expiry without waiting minutes.
    await redis!.pexpireat(key, 1);
    await expect(challengeService.consume(id, epoch, first.challengeId, firstCode)).resolves.toBe(false);
    for (let count = 1; count < 5; count++) {
      await redis!.pexpireat(cooldown, 1);
      await challengeService.issue(id);
    }
    await redis!.pexpireat(cooldown, 1);
    await expect(challengeService.issue(id)).rejects.toMatchObject({ status: 429 });
    await redis!.pexpireat(rate, 1);
    await expect(challengeService.issue(id)).resolves.toMatchObject({ expiresIn: 300 });
  });

  it('rejects mismatched accounts, challenge IDs and changed credential versions', async () => {
    const account = await passwordlessFixture();
    const other = await passwordlessFixture();
    const { id, email, auth_version: epoch } = account;
    const { challengeId } = await challengeService.issue(id);
    const code = fixtureCode(email);
    await challengeService.issue(other.id);
    await expect(challengeService.consume(other.id, other.auth_version, challengeId, code)).resolves.toBe(false);
    await expect(challengeService.consume(id, epoch, randomUUID(), code)).resolves.toBe(false);
    await db.query('UPDATE users SET auth_version=auth_version+1 WHERE id=$1', [id]);
    await expect(challengeService.consume(id, epoch, challengeId, code)).resolves.toBe(false);
    await expect(challengeService.consume(id, epoch + 1, challengeId, code)).resolves.toBe(false);
  });

  it('locks the challenge after five incorrect verification attempts', async () => {
    const { id, email, auth_version: epoch } = await passwordlessFixture();
    const { challengeId } = await challengeService.issue(id);
    const correct = fixtureCode(email);
    const wrong = (correct.startsWith('0') ? '1' : '0') + correct.slice(1);
    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(challengeService.consume(id, epoch, challengeId, wrong)).resolves.toBe(false);
    }
    expect(await redis!.hget(challengeKey(id, 'challenge'), 'attempts')).toBe('5');
    await expect(challengeService.consume(id, epoch, challengeId, correct)).resolves.toBe(false);
  });

  it('consumes once across independent Redis connections and rejects replay', async () => {
    const { id, email, auth_version: epoch } = await passwordlessFixture();
    const { challengeId } = await challengeService.issue(id);
    const code = fixtureCode(email);
    const peerRedis = redis!.duplicate();
    try {
      await peerRedis.ping();
      const peer = new DeletionChallengeService(db, peerRedis, app!.get(PasswordResetMailer));
      const results = await Promise.all([
        challengeService.consume(id, epoch, challengeId, code),
        peer.consume(id, epoch, challengeId, code),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      await expect(peer.consume(id, epoch, challengeId, code)).resolves.toBe(false);
    } finally {
      peerRedis.disconnect();
    }
  });

  it('invalidates the challenge when the fake transport rejects delivery', async () => {
    const { id, email } = await passwordlessFixture();
    sendDeletionEmail.mockImplementationOnce(async () => { throw new Error('fixture transport failure'); });
    await expect(challengeService.issue(id)).rejects.toMatchObject({ status: 503 });
    expect(deliveredCodes.has(email)).toBe(false);
    await expect(redis!.exists(challengeKey(id, 'challenge'))).resolves.toBe(0);
  });
});
