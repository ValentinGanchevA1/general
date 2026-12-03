import { AnalyticsPrivacyDatabase } from './config/analytics-privacy-database';
import { PasswordResetService } from './modules/auth/password-reset.service';
import { PasswordResetDeliveryError, PasswordResetMailer } from './modules/auth/password-reset-mailer';
import { RekognitionService } from './modules/id-verification/rekognition.service';
import { purgeAccountPresence } from './modules/users/purge-account-presence';
import { AccountCleanupQueue } from './modules/users/account-cleanup-queue';
import { StoryOperationsDatabase } from './config/story-operations-database';
import { BillingDatabase } from './config/billing-database';
import { ModerationDatabase } from './config/moderation-database';
/** Real AppModule + HTTP + Socket.IO on the existing restricted disposable DB. */
import type { AddressInfo } from 'node:net';
import { createHmac, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import Redis from 'ioredis';
import type { LoginResponse, DiscoveryResponse, AckResult, WorldDefinition } from '@g88/shared';
import { REDIS_CLIENT } from './config/redis.provider';
import { S3Service } from './common/s3.service';
import { validateDeletionTarget } from './modules/users/account-deletion-worker';

import { SocketIoWireClient } from './realtime/socket-io-wire-test-client';

const mockStripeList=jest.fn();
jest.mock('stripe',()=>{
  const {Stripe}=jest.requireActual<typeof import('stripe')>('stripe');
  return {
    __esModule:true,
    default:jest.fn((key:string)=>{
      const client=new Stripe(key);
      client.subscriptions.list=mockStripeList;
      return client;
    }),
  };
});




function safeDb(raw: string | undefined, user: string): boolean {
  try {
    const u=new URL(raw ?? '');
    return u.protocol==='postgresql:' && u.hostname==='127.0.0.1' && u.port==='5432'
      && u.pathname==='/nexa_qa_bootstrap' && u.username===user && Boolean(u.password) && !u.search && !u.hash;
  } catch { return false; }
}
const optedIn=process.env.NEXUS_GATE_23D_DISPOSABLE==='1';
const safe=process.env.GITHUB_ACTIONS==='true' && optedIn
  && safeDb(process.env.DATABASE_URL,'nexus_staging_runtime')
  && safeDb(process.env.ACCOUNT_DELETION_DATABASE_URL,'nexus_staging_deletion_worker')
  && safeDb(process.env.MODERATION_DATABASE_URL,'nexus_staging_moderation')
  && safeDb(process.env.STORY_OPERATIONS_DATABASE_URL,'nexus_staging_story_operations')
  && safeDb(process.env.ANALYTICS_PRIVACY_DATABASE_URL,'nexus_staging_analytics_privacy')
  && process.env.ANALYTICS_PRIVACY_REQUIRE_RESTRICTED_ROLE==='true'
  && safeDb(process.env.BILLING_DATABASE_URL,'nexus_staging_billing')
  && safeDb(process.env.ACCOUNT_CLEANUP_DATABASE_URL,'nexus_staging_account_cleanup')
  && process.env.REDIS_URL==='redis://127.0.0.1:6379/15'
  && process.env.ACCOUNT_DELETION_REQUIRE_WORKER==='true'
  && !process.env.FIREBASE_CREDENTIALS;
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

suite('Gate 2.3D real NestJS + Socket.IO with restricted runtime',()=>{
  let app:INestApplication|undefined;
  let db:DataSource;
  let moderation:ModerationDatabase;
  let billing:BillingDatabase;
  let cleanup:DataSource;
  let passwordReset:PasswordResetService;
  const sendRecoveryCode=jest.fn<Promise<void>,[string,string]>().mockResolvedValue(undefined);
  let redis:Redis|undefined;
  const redisClients:Redis[]=[];
  let origin:string;
  const clients:SocketIoWireClient[]=[];
  const mediaCleanup=jest.fn(async(_userId:string)=>0);
  const uploadVerification=jest.fn(async(id:string,kind:string)=>`verifications/${id}/${kind}.jpg`);
  const analyzeVerification=jest.fn(async()=>({
    status:'error',
    faceSimilarity:null,selfieFaceCount:null,idFrontFaceCount:null,
    selfieFaceConfidence:null,idFrontFaceConfidence:null,error:'fixture-outage',
  }));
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
    const mailer=new PasswordResetMailer();
    jest.spyOn(mailer,'send').mockImplementation(sendRecoveryCode);
    const moduleRef=await Test.createTestingModule({imports:[AppModule]})
      .overrideProvider(PasswordResetMailer).useValue(mailer)
      .overrideProvider(REDIS_CLIENT).useValue(redis)
      .overrideProvider(S3Service).useValue({
        deleteUserObjects:mediaCleanup,mediaReadUrl:jest.fn(async(url:string)=>url),
        uploadVerificationBuffer:uploadVerification,
        verificationReadUrl:jest.fn(async(key:string)=>'https://mock.invalid/'+key),
      })
      .overrideProvider(RekognitionService).useValue({analyzeVerification})
      .compile();
    app=moduleRef.createNestApplication({rawBody:true});
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true}));
    await app.listen(0,'127.0.0.1');
    passwordReset=moduleRef.get(PasswordResetService);
    // Keep outbox polling deterministic while exercising its real code and SQL.
    passwordReset.onModuleDestroy();
    const { ListingsExpiryService }=await import('./modules/listings/listings-expiry.service');
    moduleRef.get(ListingsExpiryService).onModuleDestroy();
    const { PostHogPrivacyService }=await import('./modules/analytics/posthog-privacy.service');
    moduleRef.get(PostHogPrivacyService).onModuleDestroy();
    const address=(app.getHttpServer() as {address():AddressInfo|string|null}).address();
    if(!address||typeof address==='string')throw new Error('Expected loopback HTTP address');
    origin='http://127.0.0.1:'+address.port;
    db=moduleRef.get<DataSource>(getDataSourceToken());
    moderation=moduleRef.get(ModerationDatabase);
    billing=moduleRef.get(BillingDatabase);
    cleanup=new DataSource({type:'postgres',url:process.env.ACCOUNT_CLEANUP_DATABASE_URL});
    await cleanup.initialize();
    expect((await db.query("SELECT current_database() AS db,current_user::text AS role,session_user::text AS login"))[0]).toEqual({db:'nexa_qa_bootstrap',role:'nexus_staging_runtime',login:'nexus_staging_runtime'});
  });
  afterAll(async()=>{
    try {
      await Promise.all(clients.map(client => client.close()));
    } finally {
      try { if(app)await app.close(); } finally {
        for(const client of redisClients)client.disconnect();
        if(cleanup?.isInitialized)await cleanup.destroy();
        if(db?.isInitialized)await db.destroy();
      }
      await sleep(50);
      // Aggregate resource types only: never URLs, credentials or user data.
      process.stdout.write('Gate 2.3D teardown resources: '+JSON.stringify(process.getActiveResourcesInfo().sort())+'\n');
    }
  });

  async function request<T>(method:string,path:string,status:number,token?:string,body?:object,headers:Record<string,string>={}):Promise<T>{
    // Use an explicitly non-pooled local HTTP connection, so test-owned
    // keep-alive sockets cannot keep the Jest child alive after app.close().
    const payload=body?JSON.stringify(body):undefined;
    const response=await new Promise<{status:number;body:string}>((resolve,reject)=>{
      const req=httpRequest(origin+'/api/v1'+path,{method,agent:false,headers:{'content-type':'application/json',...headers,...(token?{authorization:'Bearer '+token}:{}),...(payload?{'content-length':Buffer.byteLength(payload)}:{})}},res=>{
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

  it('claims and reconciles analytics deletions through the separate restricted role',async()=>{
    const { PostHogPrivacyService }=await import('./modules/analytics/posthog-privacy.service');
    const privacy=app!.get(PostHogPrivacyService);
    const queue=await app!.get(AnalyticsPrivacyDatabase).get();
    await expect(db.query('SELECT id FROM analytics_external_deletion_requests')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('UPDATE analytics_external_deletion_requests SET status=status WHERE false'))
      .rejects.toMatchObject({code:'42501'});
    await expect(queue.query('SELECT email FROM users')).rejects.toMatchObject({code:'42501'});
    await expect(queue.query('DELETE FROM analytics_external_deletion_requests WHERE false'))
      .rejects.toMatchObject({code:'42501'});

    expect(await queue.query('SELECT id FROM analytics_external_deletion_requests')).toEqual([]);
    const cutoff=new Date('2001-01-02T00:00:00Z');
    await privacy.enqueueRetentionDeletion(cutoff);
    const state=async()=> (await queue.query<Array<{
      status:string; attempts:number; submission_id:string;
    }>>('SELECT status,attempts,submission_id FROM analytics_external_deletion_requests WHERE cutoff_at=$1',[cutoff]))[0];
    const pending=await state();
    expect(pending).toMatchObject({status:'queued',attempts:0});
    const providerId=randomUUID();
    const env={
      POSTHOG_PRIVACY_ENABLED:'true',POSTHOG_DELETION_QUERY_VERIFIED:'true',
      POSTHOG_PERSONAL_API_KEY:'synthetic-fixture',POSTHOG_PROJECT_ID:'fixture',
      POSTHOG_APP_HOST:'http://127.0.0.1:1',
    };
    const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
    const fetchMock=jest.spyOn(globalThis,'fetch')
      .mockRejectedValue(new Error('Unexpected analytics fixture request'))
      .mockRejectedValueOnce(new Error('Synthetic connection lost after submission'))
      .mockResolvedValueOnce(Response.json({results:[{id:providerId,submission_id:pending!.submission_id}]}))
      .mockResolvedValueOnce(Response.json({id:providerId,status:'completed'}));
    try {
      Object.assign(process.env,env);
      await privacy.processPending();
      expect(await state()).toMatchObject({status:'failed',attempts:1});
      expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('POST');
      await queue.query('UPDATE analytics_external_deletion_requests SET next_attempt_at=now() WHERE cutoff_at=$1',[cutoff]);
      await privacy.processPending();
      expect(await state()).toMatchObject({status:'submitted',attempts:2});
      expect(String(fetchMock.mock.calls[1]?.[0])).toContain('offset=0');
      await privacy.processPending();
      expect(await state()).toMatchObject({status:'completed',attempts:2});
      expect(fetchMock.mock.calls.map(([,options])=>options?.method??'GET')).toEqual(['POST','GET','GET']);
    } finally {
      fetchMock.mockRestore();
      for(const [key,value] of Object.entries(previous)){
        if(value===undefined)delete process.env[key];
        else process.env[key]=value;
      }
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
    const rotated=await request<{refreshToken:string}>('POST','/auth/refresh',200,undefined,
      {refreshToken:login.tokens.refreshToken});
    expect(rotated.refreshToken).toBeTruthy();
    expect(rotated.refreshToken).not.toBe(login.tokens.refreshToken);
    await request('POST','/auth/refresh',401,undefined,{refreshToken:login.tokens.refreshToken});
    await request('POST','/auth/refresh',401,undefined,{refreshToken:rotated.refreshToken});
    await expect(db.query('UPDATE refresh_tokens SET expires_at=now() WHERE false'))
      .rejects.toMatchObject({code:'42501'});
    await expect(db.query('SELECT created_at FROM refresh_tokens LIMIT 0'))
      .rejects.toMatchObject({code:'42501'});
    const at=login.tokens.accessToken,bt=b.tokens.accessToken,ct=outsider.tokens.accessToken;
    const digestPath='/notifications/digest/run';
    await request('POST',digestPath,403,at);
    for(const accessToken of [at,bt,ct]){
      await request('POST','/notifications/device-token',204,accessToken,{token:randomUUID(),platform:'ios'});
    }
    const extraToken={token:randomUUID(),platform:'android'};
    await request('POST','/notifications/device-token',401,undefined,extraToken);
    await request('POST','/notifications/device-token',204,bt,extraToken);
    await request('POST','/notifications/device-token',204,bt,extraToken);
    const extraTokenOwners=()=>db.query('SELECT user_id FROM device_tokens WHERE token=$1',[extraToken.token]);
    expect(await extraTokenOwners()).toEqual([{user_id:b.user.id}]);
    await request('DELETE','/notifications/device-token',204,ct,{token:extraToken.token});
    expect(await extraTokenOwners()).toEqual([{user_id:b.user.id}]);
    await request('DELETE','/notifications/device-token',204,bt,{token:extraToken.token});
    expect(await extraTokenOwners()).toEqual([]);
    expect(await request('PATCH','/notifications/preferences',200,bt,{preferences:{digest:false}}))
      .toMatchObject({digest:false});
    expect(await request('GET','/notifications/preferences',200,ct)).toMatchObject({digest:true});
    await db.query(
      "INSERT INTO waves(from_user_id,to_user_id) VALUES($1,$2),($3,$1)",
      [b.user.id,a.user.id,outsider.user.id],
    );
    await db.query(
      `INSERT INTO notification_frequency_caps(user_id,channel,window_bucket,send_count,expires_at)
       VALUES($1,'digest',0,1,now()-interval '1 minute')`,[a.user.id],
    );
    for(const sql of [
      'SELECT id FROM device_tokens LIMIT 0',
      'UPDATE device_tokens SET platform=platform WHERE false',
      'UPDATE notification_preferences SET channel=channel WHERE false',
      'UPDATE notification_frequency_caps SET window_bucket=window_bucket WHERE false',
    ]) await expect(db.query(sql)).rejects.toMatchObject({code:'42501'});
    const digestSecret=randomUUID();
    process.env.NOTIFICATIONS_DIGEST_SECRET=digestSecret;
    try {
      await request('POST',digestPath,403,at,undefined,{'x-digest-secret':randomUUID()});
      for(let attempt=0;attempt<2;attempt++){
        expect(await request('POST',digestPath,201,undefined,undefined,{'x-digest-secret':digestSecret}))
          .toEqual({candidates:2,sent:0});
      }
    } finally {
      delete process.env.NOTIFICATIONS_DIGEST_SECRET;
    }
    expect(await db.query("SELECT user_id,send_count FROM notification_frequency_caps WHERE channel='digest'"))
      .toEqual([{user_id:a.user.id,send_count:2}]);
    await expect(db.query("UPDATE users SET verification_level='id' WHERE id=$1",[a.user.id]))
      .rejects.toMatchObject({code:'42501'});
    await request('POST','/reports',201,ct,{targetType:'user',targetId:b.user.id,reason:'spam'});
    await request('POST','/reports',201,ct,{targetType:'user',targetId:b.user.id,reason:'child_safety'});
    await request('GET','/admin/content-reports',403,ct);
    process.env.ADMIN_USER_IDS=a.user.id;
    const moderationUrl=process.env.MODERATION_DATABASE_URL!;
    try {
      delete process.env.MODERATION_DATABASE_URL;
      await request('GET','/admin/content-reports',503,at);
      process.env.MODERATION_DATABASE_URL=process.env.DATABASE_URL!;
      await request('GET','/admin/content-reports',503,at);
    } finally {
      process.env.MODERATION_DATABASE_URL=moderationUrl;
    }
    const reports=await request<{items:Array<{id:string; targetId:string; reason:string}>}>('GET','/admin/content-reports',200,at);
    const report=reports.items.find(item=>item.targetId===b.user.id);
    expect(report?.reason).toBe('child_safety');
    expect(await request('POST','/admin/content-reports/'+report!.id+'/decide',201,at,{decision:'dismiss'}))
      .toEqual({status:'dismissed'});
    await expect(db.query("UPDATE content_abuse_reports SET status='dismissed' WHERE false")).rejects.toMatchObject({code:'42501'});
    await expect(db.query('UPDATE event_reviews SET hidden_at=now() WHERE false')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('SELECT selfie_url FROM user_id_verifications')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('UPDATE users SET id_verified_at=now() WHERE false')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('SET ROLE nexus_staging_moderation')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('SELECT user_id FROM account_cleanup.jobs')).rejects.toMatchObject({code:'42501'});
    await expect(cleanup.query('SELECT id FROM public.users')).rejects.toMatchObject({code:'42501'});
    // Synthetic media and coarsened coordinates exercise moderation and author deletion.
    const stories=await db.query<Array<{id:string}>>(`
      INSERT INTO stories(author_id,media_url,media_type,location,location_h3_r4,location_h3_r5,
        location_h3_r6,location_h3_r7,location_h3_r8,location_h3_r9,location_h3_r10,
        approx_lat,approx_lng,expires_at)
      SELECT $1::uuid,'https://mock.invalid/story.jpg','image',ST_SetSRID(ST_MakePoint(27.9,43.2),4326)::geography,
        'qa-r4','qa-r5','qa-r6','qa-r7','qa-r8','qa-r9','qa-r10',43.2,27.9,now()+interval '1 hour'
      FROM generate_series(1,2) RETURNING id`,[b.user.id]);
    const storyId=stories[0]!.id;
    const authorStoryId=stories[1]!.id;
    await request('GET','/stories/'+storyId,200,ct);
    await request('POST','/reports',201,ct,{targetType:'story',targetId:storyId,reason:'privacy'});
    const storyQueue=await request<{items:Array<{id:string; targetId:string}>}>('GET','/admin/content-reports',200,at);
    const storyReport=storyQueue.items.find(item=>item.targetId===storyId);
    expect(storyReport).toBeDefined();
    expect(await request('POST','/admin/content-reports/'+storyReport!.id+'/decide',201,at,{decision:'hide_story'}))
      .toEqual({status:'hidden'});
    await request('GET','/stories/'+storyId,404,ct);
    await expect(db.query('UPDATE stories SET moderated_at=now() WHERE id=$1',[storyId]))
      .rejects.toMatchObject({code:'42501'});
    await expect(db.query('SELECT location FROM stories WHERE id=$1',[storyId]))
      .rejects.toMatchObject({code:'42501'});
    await expect(db.query('UPDATE stories SET deleted_at=NULL WHERE id=$1',[storyId]))
      .rejects.toMatchObject({code:'42501'});
    await request('DELETE','/stories/'+authorStoryId,404,ct);
    await request('DELETE','/stories/'+authorStoryId,204,bt);
    await request('GET','/stories/'+authorStoryId,404,ct);
    const billingUrl=process.env.BILLING_DATABASE_URL!;
    try {
      delete process.env.BILLING_DATABASE_URL;
      await expect(billing.get()).rejects.toMatchObject({status:503});
      process.env.BILLING_DATABASE_URL=process.env.DATABASE_URL!;
      await expect(billing.get()).rejects.toMatchObject({status:503});
    } finally {
      process.env.BILLING_DATABASE_URL=billingUrl;
    }
    const billingDb=await billing.get();
    for (const statement of [
      "UPDATE users SET subscription_tier='premium' WHERE false",
      "INSERT INTO users(subscription_tier) SELECT 'premium' WHERE false",
      "UPDATE users SET stripe_customer_id='fixture' WHERE false",
      "UPDATE users SET stripe_subscription_id='fixture' WHERE false",
      'SELECT stripe_customer_id FROM users WHERE false',
      'SELECT stripe_reconcile_generation FROM users WHERE false',
      'UPDATE users SET stripe_reconcile_generation=0 WHERE false',
      'SET ROLE nexus_staging_billing',
      'UPDATE stories SET deleted_at=now() WHERE false',
      'SELECT public.nexus_expire_stories()',
      'SELECT public.nexus_remove_owned_story(NULL::uuid)',
    ]) await expect(db.query(statement)).rejects.toMatchObject({code:'42501'});
    for (const statement of [
      'SELECT password_hash FROM public.users WHERE false',
      'UPDATE users SET verification_level=verification_level WHERE false',
      'SELECT public.nexus_expire_stories()',
    ]) await expect(billingDb.query(statement)).rejects.toMatchObject({code:'42501'});
    await billingDb.query("UPDATE users SET stripe_customer_id='cus_disposable' WHERE id=$1",[a.user.id]);
    const webhook = { type:'customer.subscription.updated', data:{ object:{
      id:'sub_disposable', customer:'cus_disposable', status:'active',
      items:{ data:[{ price:{ id:'price_disposable' } }] },
    } } };
    const previousStripeEnv = {
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
      STRIPE_PRICE_PREMIUM: process.env.STRIPE_PRICE_PREMIUM,
    };
    try {
      process.env.STRIPE_SECRET_KEY='sk_test_disposable_fixture';
      process.env.STRIPE_WEBHOOK_SECRET='whsec_disposable_fixture';
      process.env.STRIPE_PRICE_PREMIUM='price_disposable';
      const path='/subscriptions/webhook';
      const signed=(event:object)=>{
        const timestamp=Math.floor(Date.now()/1000);
        const digest=createHmac('sha256',process.env.STRIPE_WEBHOOK_SECRET!)
          .update(timestamp+'.'+JSON.stringify(event)).digest('hex');
        return {'stripe-signature':'t='+timestamp+',v1='+digest};
      };
      mockStripeList.mockImplementation(()=>{throw new Error('Unexpected Stripe fixture request');});
      await request('POST',path,400,undefined,webhook,{'stripe-signature':'t=1,v1=invalid'});
      try {
        process.env.BILLING_DATABASE_URL=process.env.DATABASE_URL!;
        await request('POST',path,503,undefined,webhook,signed(webhook));
      } finally {
        process.env.BILLING_DATABASE_URL=billingUrl;
      }
      expect(mockStripeList).not.toHaveBeenCalled();
      const tier=()=>db.query('SELECT subscription_tier FROM users WHERE id=$1',[a.user.id]);
      expect(await tier()).toEqual([{subscription_tier:'free'}]);
      mockStripeList.mockReturnValueOnce([webhook.data.object]);
      expect(await request('POST',path,200,undefined,webhook,signed(webhook))).toEqual({received:true});
      expect(await tier()).toEqual([{subscription_tier:'premium'}]);
      await request('POST',path,503,undefined,webhook,signed(webhook));
      expect(await tier()).toEqual([{subscription_tier:'premium'}]);

      let began!:()=>void;
      let release!:()=>void;
      const started=new Promise<void>(resolve=>{began=resolve;});
      const blocked=new Promise<void>(resolve=>{release=resolve;});
      mockStripeList.mockReturnValueOnce((async function*(){
        began();
        await blocked;
        yield webhook.data.object;
      })());
      const slower=request('POST',path,200,undefined,webhook,signed(webhook));
      const cancellation={...webhook,type:'customer.subscription.deleted'};
      try {
        await Promise.race([started,slower.then(()=>{throw new Error('Expected concurrent Stripe read');})]);
        mockStripeList.mockReturnValueOnce([]);
        await request('POST',path,200,undefined,cancellation,signed(cancellation));
        expect(await tier()).toEqual([{subscription_tier:'free'}]);
      } finally {
        release();
        await slower;
      }
      expect(await tier()).toEqual([{subscription_tier:'free'}]);
      // Replay the old signed active snapshot after cancellation. A current
      // provider read still determines the locally stored entitlement.
      const replaySignature=signed(webhook);
      mockStripeList.mockReturnValueOnce([]).mockReturnValueOnce([]);
      await request('POST',path,200,undefined,webhook,replaySignature);
      await request('POST',path,200,undefined,webhook,replaySignature);
      expect(await tier()).toEqual([{subscription_tier:'free'}]);

      await request('POST',path,503,undefined,webhook,signed(webhook));
      expect(await tier()).toEqual([{subscription_tier:'free'}]);
      expect(mockStripeList).toHaveBeenLastCalledWith({customer:'cus_disposable',limit:100});
    } finally {
      mockStripeList.mockReset();
      for (const [key,value] of Object.entries(previousStripeEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key]=value;
      }
    }
    const seedStory = async (interval: string) => {
      const [story] = await db.query<Array<{id:string}>>(
        `INSERT INTO stories(author_id,media_url,media_type,location,expires_at,
          location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,location_h3_r8,
          location_h3_r9,location_h3_r10,approx_lat,approx_lng)
         VALUES($1,'https://mock.invalid/story','image',ST_SetSRID(ST_MakePoint(0,0),4326)::geography,
           now()+$2::interval,'r4','r5','r6','r7','r8','r9','r10',0,0) RETURNING id`,
        [a.user.id,interval]);
      return story!.id;
    };
    const ownedStory=await seedStory('1 hour');
    await request('DELETE','/stories/'+ownedStory,404,bt);
    const operations=await app!.get(StoryOperationsDatabase).get();
    await expect(operations.query('UPDATE stories SET deleted_at=now() WHERE false')).rejects.toMatchObject({code:'42501'});
    await expect(operations.query(
      'SELECT token_hash FROM account_cleanup.story_removal_requests',
    )).rejects.toMatchObject({code:'42501'});
    await expect(operations.query(
      "INSERT INTO account_cleanup.story_removal_requests (token_hash, story_id, actor_id) VALUES ($1,$2,$3)",
      [Buffer.alloc(32),ownedStory,a.user.id],
    )).rejects.toMatchObject({code:'42501'});
    expect(await operations.query(
      'SELECT id FROM public.nexus_remove_owned_story($1)',[randomUUID()],
    )).toEqual([]);
    expect(await operations.query('SELECT id FROM public.nexus_expire_stories()'))
      .not.toContainEqual({id:ownedStory});
    await request('DELETE','/stories/'+ownedStory,204,at);
    const expiredStory=await seedStory('-1 minute');
    expect(await operations.query('SELECT id FROM public.nexus_expire_stories()'))
      .toContainEqual({id:expiredStory});
    expect(await new AccountCleanupQueue(cleanup, async id => { await mediaCleanup(id); }).snapshot())
      .toEqual({pending:0,ready:0,expiredLeases:0,retried:0,oldestSeconds:0});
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
    const filteredIds=async(filters:object)=>(await request<DiscoveryResponse>(
      'POST','/discovery/nearby',200,bt,{...discovery,...filters},
    )).points.flatMap(point=>point.kind==='cluster'?[]:[point.id]);
    expect(await filteredIds({topic:'qa-event',rankBy:'newest'})).toContain(event.id);
    expect(await filteredIds({listingMode:'sell',marketplaceKind:'for_sale',rankBy:'distance'}))
      .toContain(listing.id);
    expect(await filteredIds({listingMode:'buy',marketplaceKind:'for_sale'})).not.toContain(listing.id);

    const {computeH3Cells}=await import('@g88/shared');
    const cells=computeH3Cells(location.lat,location.lng);
    await db.query(
      `UPDATE users SET visibility='public', location=ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,
        location_h3_r4=$3,location_h3_r5=$4,location_h3_r6=$5,location_h3_r7=$6,
        location_h3_r8=$7,location_h3_r9=$8,location_h3_r10=$9,
        open_to_dating=true, gender=CASE WHEN id=$10 THEN 'woman' ELSE 'man' END,
        seeking_genders=CASE WHEN id=$10 THEN ARRAY['man'] WHEN id=$11 THEN ARRAY['woman']
          ELSE ARRAY['non_binary'] END
       WHERE id=ANY($12::uuid[])`,
      [location.lng,location.lat,cells.r4,cells.r5,cells.r6,cells.r7,cells.r8,cells.r9,cells.r10,
        a.user.id,b.user.id,[a.user.id,b.user.id,outsider.user.id]],
    );
    expect(await filteredIds({datingOnly:true})).toEqual([a.user.id]);
    expect(await filteredIds({datingOnly:true,rankBy:'distance'})).toEqual([a.user.id]);
    const friendPair=[a.user.id,b.user.id].sort();
    await db.query('INSERT INTO friendships(user_low_id,user_high_id) VALUES($1,$2)',friendPair);
    try {
      expect(await filteredIds({friendsOnly:true,datingOnly:true})).toEqual([a.user.id]);
      const clustered=await request<DiscoveryResponse>('POST','/discovery/nearby',200,bt,
        {...discovery,zoom:13,friendsOnly:true});
      expect(clustered.points).toHaveLength(1);
      expect(clustered.points[0]).toMatchObject({kind:'cluster'});
      process.env.DISCOVERY_SQL_TOPK='1';
      expect(await filteredIds({friendsOnly:true})).toEqual([a.user.id]);
      process.env.DISCOVERY_THIN_SQL_TOPK='1';
      process.env.DISCOVERY_THIN_INLINE_CANDIDATES='1';
      expect(await filteredIds({friendsOnly:true})).toEqual([a.user.id]);
      expect(await filteredIds({topic:'qa-event',listingMode:'sell',marketplaceKind:'for_sale'}))
        .toContain(event.id);
    } finally {
      delete process.env.DISCOVERY_SQL_TOPK;
      delete process.env.DISCOVERY_THIN_SQL_TOPK;
      delete process.env.DISCOVERY_THIN_INLINE_CANDIDATES;
      await db.query('DELETE FROM friendships WHERE user_low_id=$1 AND user_high_id=$2',friendPair);
    }
    // Seed only eligibility-independent fixture data. Reporting and hiding
    // use their actual NestJS routes and the restricted database grants.
    const [review]=await db.query<Array<{id:string}>>(
      'INSERT INTO event_reviews(event_id,user_id,rating) VALUES($1,$2,5) RETURNING id',[event.id,b.user.id]);
    expect(review?.id).toBeTruthy();
    const eventReport='/events/'+event.id+'/reviews/'+review!.id+'/report';
    expect(await request('POST',eventReport,201,ct,{reason:'abuse'})).toEqual({reported:true});
    await request('GET','/admin/event-reviews/reports',403,ct);
    const reviewQueue=await request<{items:Array<{reviewId:string}>}>('GET','/admin/event-reviews/reports',200,at);
    expect(reviewQueue.items.map(item=>item.reviewId)).toContain(review!.id);
    expect(await request('POST','/admin/event-reviews/'+event.id+'/'+review!.id+'/hide',201,at)).toEqual({hidden:true});
    await request('POST',eventReport,404,ct,{reason:'abuse'});
    // Seed a matched DM as a setup fixture; opening and sending use real endpoints.
    const [dm]=await db.query<Array<{id:string}>>("INSERT INTO conversations(participant_ids,status,initiated_by) VALUES($1::uuid[],'accepted',$2) RETURNING id",[[a.user.id,b.user.id].sort(),a.user.id]);
    expect(dm?.id).toBeTruthy();
    expect((await request<{conversationId:string}>('POST','/conversations',201,at,{targetUserId:b.user.id})).conversationId).toBe(dm!.id);
    const socketUrl=origin.replace('http:','ws:')+'/socket.io/?EIO=4&transport=websocket';
    const first=new SocketIoWireClient(socketUrl),second=new SocketIoWireClient(socketUrl),third=new SocketIoWireClient(socketUrl);
    clients.push(first,second,third);
    await Promise.all([first.connect(at),second.connect(bt),third.connect(ct)]);
    for(let beat=0;beat<2;beat++){
      expect(await first.emitWithAck<AckResult<{cellId:string}>>('presence:update',{location}))
        .toEqual({ok:true,data:{cellId:expect.any(String)}});
    }
    expect(await redis!.get('presence:user:'+a.user.id)).toBe('1');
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
    await db.query("INSERT INTO waves(from_user_id,to_user_id,conversation_id) VALUES($1,$2,$3)",[a.user.id,b.user.id,dm!.id]);
    const moderator=await moderation.get();
    const image=Buffer.from('synthetic image payload').toString('base64');
    const pending=await request<{status:string;verificationId:string}>('POST','/verification/id/submit',201,bt,{
      selfie:image,idFront:image,selfieContentType:'image/jpeg',idFrontContentType:'image/jpeg',
    });
    expect(pending.status).toBe('pending');
    expect(pending.verificationId).toBeTruthy();
    expect(uploadVerification).toHaveBeenCalledTimes(2);
    expect(analyzeVerification).toHaveBeenCalledWith(image,image);
    const verification={id:pending.verificationId};
    const detail=await request<{rekognitionStatus:string}>('GET','/admin/verifications/pending/'+b.user.id,200,at);
    expect(detail.rekognitionStatus).toBe('error');
    const decisionPath='/admin/verifications/pending/'+b.user.id+'/decide';
    await request('POST',decisionPath,403,ct,{decision:'approved'});
    expect(await request('POST',decisionPath,201,at,{decision:'approved'}))
      .toEqual({status:'verified',verificationId:verification.id});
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
    expect(await moderator.query('SELECT reviewed_by FROM user_id_verifications WHERE id=$1',[verification.id]))
      .toEqual([{reviewed_by:a.user.id}]);
    expect(await request('DELETE','/users/me',503,at,{confirm:'DELETE',password}))
      .toMatchObject({code:'account.deletion_unavailable'});
    expect(await cleanup.query('SELECT user_id FROM account_cleanup.jobs WHERE user_id=$1',[a.user.id])).toEqual([]);
    expect(await db.query('SELECT id FROM users WHERE id=$1',[a.user.id])).toEqual([{id:a.user.id}]);
    expect(await db.query('SELECT id FROM conversations WHERE id=$1',[dm!.id])).toEqual([{id:dm!.id}]);
    expect(await moderator.query('SELECT reviewed_by FROM user_id_verifications WHERE id=$1',[verification.id]))
      .toEqual([{reviewed_by:a.user.id}]);
    expect((await db.query('SELECT id FROM analytics_events WHERE subject_hash=$1',[hash])).length).toBeGreaterThan(0);
    expect(mediaCleanup).not.toHaveBeenCalled();
    await request('DELETE','/users/me',204,at,{confirm:'DELETE',password});
    expect(mediaCleanup).not.toHaveBeenCalled();
    expect((await db.query('SELECT id FROM users WHERE id=$1',[a.user.id])).length).toBe(0);
    expect(await db.query('SELECT user_id FROM device_tokens WHERE user_id=$1',[a.user.id])).toEqual([]);
    expect(await db.query('SELECT user_id FROM device_tokens WHERE user_id=$1',[b.user.id]))
      .toEqual([{user_id:b.user.id}]);
    expect(await db.query('SELECT user_id FROM notification_frequency_caps WHERE user_id=$1',[a.user.id])).toEqual([]);
    expect((await db.query('SELECT id FROM users WHERE id=$1',[b.user.id])).length).toBe(1);
    expect((await db.query('SELECT id FROM conversations WHERE id=$1',[dm!.id])).length).toBe(0);
    expect((await moderator.query('SELECT reviewed_by,status FROM user_id_verifications WHERE id=$1',[verification.id]))[0]).toEqual({reviewed_by:null,status:'verified'});
    expect((await db.query('SELECT id FROM analytics_events WHERE subject_hash=$1',[hash])).length).toBe(0);
    expect((await db.query('SELECT user_id FROM analytics_subjects WHERE user_id=$1',[a.user.id])).length).toBe(0);
    const state=()=>cleanup.query<Array<{user_id:string; attempts:number}>>(
      'SELECT user_id,attempts FROM account_cleanup.jobs WHERE user_id=$1',[a.user.id]);
    expect(await state()).toEqual([{user_id:a.user.id,attempts:0}]);
    const {PresenceService}=await import('./modules/presence/presence.service');
    const presence=app!.get(PresenceService);
    await expect(presence.heartbeat(a.user.id,location)).rejects.toThrow('Presence account unavailable');
    await presence.markOffline(a.user.id);
    const presenceKey='presence:user:'+a.user.id;
    const cellKey='presence:user_cell:'+a.user.id;
    const seenKey='presence:last_seen:'+a.user.id;
    const membership='presence:cell:qa-cleanup';
    await redis!.mset(presenceKey,'1',cellKey,'qa-cleanup',seenKey,'1');
    await redis!.zadd(membership,1,a.user.id);
    const bucket='nexa-cleanup-ci-fixture';
    const target={bucket,expectedBucketOwner:'123456789012'};
    const previousBucket=process.env.AWS_S3_BUCKET;
    process.env.AWS_S3_BUCKET=bucket;
    let storage:S3Service;
    try {
      storage=new S3Service();
    } finally {
      if(previousBucket===undefined)delete process.env.AWS_S3_BUCKET;
      else process.env.AWS_S3_BUCKET=previousBucket;
    }
    const {S3Client,ListObjectVersionsCommand,DeleteObjectsCommand}=await import('@aws-sdk/client-s3');
    const storageKey=`avatars/${a.user.id}/fixture.jpg`;
    const versions=new Set(['before-first-sweep']);
    const markers=new Set<string>();
    const deletedVersions:string[]=[];
    const mockedStorageSweep=async(id:string)=>{
      // Intercept the SDK transport locally. These are command and queue checks.
      const send=jest.spyOn(S3Client.prototype,'send').mockImplementation(async (command:unknown)=>{
        if(command instanceof ListObjectVersionsCommand){
          expect(command.input).toMatchObject({Bucket:bucket,ExpectedBucketOwner:target.expectedBucketOwner});
          if(command.input.Prefix!==`avatars/${id}/`)return {};
          return {
            Versions:[...versions].map(VersionId=>({Key:storageKey,VersionId})),
            DeleteMarkers:[...markers].map(VersionId=>({Key:storageKey,VersionId})),
          };
        }
        if(!(command instanceof DeleteObjectsCommand))throw new Error('Unexpected cleanup command');
        expect(command.input).toMatchObject({Bucket:bucket,ExpectedBucketOwner:target.expectedBucketOwner});
        for(const object of command.input.Delete?.Objects??[]){
          expect(object.Key).toBe(storageKey);
          if(!object.VersionId)throw new Error('Expected explicit version ID');
          versions.delete(object.VersionId);
          markers.delete(object.VersionId);
          deletedVersions.push(object.VersionId);
        }
        return {};
      });
      try {
        return await storage.deleteUserObjects(id,AbortSignal.timeout(5000),target);
      } finally {
        send.mockRestore();
      }
    };
    const queue=new AccountCleanupQueue(cleanup,async id=>{
      await purgeAccountPresence(redis!,id);
      await mediaCleanup(id);
    });
    expect(await queue.runOnce()).toBe('idle');
    expect(await queue.snapshot()).toEqual({
      pending:1,ready:0,expiredLeases:0,retried:0,oldestSeconds:expect.any(Number),
    });
    const due=()=>cleanup.query("UPDATE account_cleanup.jobs SET available_at=now() WHERE user_id=$1",[a.user.id]);
    await due();
    mediaCleanup.mockRejectedValueOnce(new Error('Mock provider outage'));
    expect(await queue.runOnce()).toBe('retry');
    expect(await state()).toEqual([{user_id:a.user.id,attempts:1}]);
    expect(await redis!.mget(presenceKey,cellKey,seenKey)).toEqual([null,null,null]);
    expect(await redis!.zscore(membership,a.user.id)).toBeNull();
    const fenceKey='presence:deleted:'+a.user.id;
    expect(await redis!.get(fenceKey)).toBe('1');
    expect(await redis!.ttl(fenceKey)).toBeGreaterThan(24*60*60);
    // Model a heartbeat and disconnect that passed their DB check before deletion.
    // The production Redis scripts still run on the real server.
    const preDeletionRead=jest.spyOn(db,'query').mockResolvedValueOnce([{id:a.user.id}])
      .mockResolvedValueOnce([{id:a.user.id}]);
    try {
      await expect(presence.heartbeat(a.user.id,location)).rejects.toThrow('Presence account unavailable');
      await presence.markOffline(a.user.id);
    } finally {
      preDeletionRead.mockRestore();
    }
    expect(await redis!.mget(presenceKey,cellKey,seenKey)).toEqual([null,null,null]);
    expect(await queue.runOnce()).toBe('idle');
    await due();

    // An in-flight worker holds the lease. Once the lease expires, a second
    // worker completes the job and the stale worker cannot acknowledge it.
    let markEntered!:()=>void;
    let release!:()=>void;
    const entered=new Promise<void>(resolve=>{markEntered=resolve;});
    const released=new Promise<void>(resolve=>{release=resolve;});
    const stale=new AccountCleanupQueue(cleanup,async ()=>{
      markEntered();
      await released;
    }).runOnce();
    try {
      await Promise.race([entered,stale.then(()=>{throw new Error('Expected first lease claim');})]);
      expect(await queue.runOnce()).toBe('idle');
      await cleanup.query("UPDATE account_cleanup.jobs SET lease_until=now()-interval '1 second' WHERE user_id=$1",[a.user.id]);
      expect(await queue.snapshot()).toEqual({
        pending:1,ready:1,expiredLeases:1,retried:1,oldestSeconds:expect.any(Number),
      });
      mediaCleanup.mockImplementationOnce(mockedStorageSweep);
      expect(await queue.runOnce()).toBe('reconcile');
      expect(deletedVersions).toEqual(['before-first-sweep']);
    } finally {
      release();
    }
    expect(await stale).toBe('lease_lost');
    expect(await state()).toEqual([{user_id:a.user.id,attempts:3}]);
    expect(await queue.runOnce()).toBe('idle');
    versions.add('after-first-sweep');
    markers.add('after-first-marker');
    await redis!.mset(presenceKey,'late',cellKey,'qa-cleanup',seenKey,'late');
    await redis!.zadd(membership,1,a.user.id);
    await cleanup.query(
      "UPDATE account_cleanup.jobs SET first_sweep_at=now()-interval '25 hours', available_at=now() WHERE user_id=$1",
      [a.user.id],
    );
    mediaCleanup.mockImplementationOnce(mockedStorageSweep);
    expect(await new AccountCleanupQueue(cleanup,async id=>{
      await purgeAccountPresence(redis!,id);
      await mediaCleanup(id);
    }).runOnce()).toBe('complete');
    expect(deletedVersions).toEqual(['before-first-sweep','after-first-sweep','after-first-marker']);
    expect(versions.size+markers.size).toBe(0);
    expect(await redis!.mget(presenceKey,cellKey,seenKey)).toEqual([null,null,null]);
    expect(await redis!.zscore(membership,a.user.id)).toBeNull();
    expect(await state()).toEqual([]);
    expect(await queue.runOnce()).toBe('idle');
    expect(mediaCleanup.mock.calls).toEqual([[a.user.id],[a.user.id],[a.user.id]]);
    await request('GET','/worlds',401,at);
  });

  it('runs the listing expiry job with restricted SQL and real Redis',async()=>{
    const account=await request<LoginResponse>('POST','/auth/register',201,undefined,
      {email:'qa-expiry-'+randomUUID()+'@example.invalid',password:'Initial-'+randomUUID(),
        displayName:'QA Listing Expiry',dateOfBirth:'1990-01-01'});
    const listing=await request<{id:string}>('POST','/marketplace',201,account.tokens.accessToken,{
      title:'QA expiry listing',priceCents:100,currency:'EUR',category:'other',
      marketplaceKind:'for_sale',location:{lat:43.2,lng:27.9},
    });
    const [expired]=await db.query<Array<{expires_at:Date}>>(
      `WITH expired AS (
        UPDATE listings SET expires_at=now()-interval '1 minute' WHERE id=$1
        RETURNING expires_at
      ) SELECT expires_at FROM expired`,[listing.id],
    );
    const { ListingsExpiryService }=await import('./modules/listings/listings-expiry.service');
    const job=app!.get(ListingsExpiryService);
    const key=`discovery:listing-expiry:done:${listing.id}:${expired!.expires_at.getTime()}`;
    expect(await redis!.get(key)).toBeNull();
    await job.sweep();
    expect(await redis!.get(key)).toBe('1');
    const before=await redis!.pexpire(key,30_000);
    expect(before).toBe(1);
    await job.sweep();
    const ttl=await redis!.pttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(30_000);
    expect(await redis!.get(key)).toBe('1');
    expect(await db.query('SELECT status FROM listings WHERE id=$1',[listing.id])).toEqual([{status:'active'}]);
    expect(await db.query('SELECT id FROM v_discoverable_entity WHERE id=$1',[listing.id])).toEqual([]);
  });

  it('resets credentials through the restricted HTTP and encrypted mail outbox',async()=>{
    const email='qa-recovery-'+randomUUID()+'@example.invalid';
    const password='Initial-'+randomUUID();
    const newPassword='Reset-'+randomUUID();
    const account=await request<LoginResponse>('POST','/auth/register',201,undefined,
      {email,password,displayName:'QA Recovery',dateOfBirth:'1990-01-01'});
    const forgot=(recipient:string)=>request('POST','/auth/forgot-password',200,undefined,{email:recipient});
    expect(await forgot('unknown-'+randomUUID()+'@example.invalid')).toEqual(await forgot(email));
    const challenges=()=>db.query<Array<{
      id:string; attempts:number; delivery_attempts:number; delivery_ciphertext:string|null;
    }>>('SELECT id,attempts,delivery_attempts,delivery_ciphertext FROM password_reset_requests WHERE user_id=$1',[account.user.id]);
    const [firstChallenge]=await challenges();
    expect(firstChallenge?.delivery_ciphertext).toBeTruthy();
    await forgot(email);
    expect((await challenges()).map(row=>row.id)).toEqual([firstChallenge!.id]);
    await expect(db.query('UPDATE password_reset_requests SET user_id=user_id WHERE false'))
      .rejects.toMatchObject({code:'42501'});
    await expect(db.query('SELECT requested_at FROM password_reset_requests LIMIT 0'))
      .rejects.toMatchObject({code:'42501'});
    await expect(db.query('UPDATE password_reset_rate_limits SET subject_hash=subject_hash WHERE false'))
      .rejects.toMatchObject({code:'42501'});

    sendRecoveryCode.mockRejectedValueOnce(new PasswordResetDeliveryError('provider_unavailable',true,503));
    await passwordReset.deliverPending();
    expect((await challenges())[0]).toMatchObject({id:firstChallenge!.id,delivery_attempts:1});
    await passwordReset.deliverPending();
    expect(sendRecoveryCode).toHaveBeenCalledTimes(1);
    await db.query('UPDATE password_reset_requests SET next_delivery_at=now() WHERE user_id=$1',[account.user.id]);
    await passwordReset.deliverPending();
    expect(sendRecoveryCode).toHaveBeenCalledTimes(2);
    const [recipient,resetCode]=sendRecoveryCode.mock.calls[1]!;
    expect(recipient).toBe(email);
    expect(resetCode).toMatch(/^\d{8}$/);
    expect((await challenges())[0]).toMatchObject({delivery_attempts:2,delivery_ciphertext:null});

    const wrongCode=resetCode==='00000000'?'00000001':'00000000';
    await request('POST','/auth/reset-password',400,undefined,{email,resetCode:wrongCode,newPassword});
    expect((await challenges())[0]?.attempts).toBe(1);
    await request('POST','/auth/reset-password',200,undefined,{email,resetCode,newPassword});
    expect(await challenges()).toEqual([]);
    await request('POST','/auth/reset-password',400,undefined,{email,resetCode,newPassword});
    await request('POST','/auth/refresh',401,undefined,{refreshToken:account.tokens.refreshToken});
    await request('GET','/worlds',401,account.tokens.accessToken);
    await request('POST','/auth/login',401,undefined,{email,password});
    await request('POST','/auth/login',200,undefined,{email,password:newPassword});
  });
});
