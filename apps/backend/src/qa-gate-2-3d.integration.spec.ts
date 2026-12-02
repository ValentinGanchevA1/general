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
import { SecurityDataSources } from './config/security-data-sources';
import { IdVerificationGateway } from './modules/id-verification/gateways/id-verification.gateway';

const NAMESPACE='/realtime';
interface WireMessageEvent {
  data: unknown;
}

interface WireCloseEvent {
  code: number;
  reason: string;
}

interface WireWebSocket {
  readonly readyState: number;
  onmessage: ((event: WireMessageEvent) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: WireCloseEvent) => void) | null;
  send(data: string): void;
  close(): void;
}

type WireWebSocketConstructor = new (url: string) => WireWebSocket;

interface AckWaiter {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Minimal Engine.IO v4 + Socket.IO v4 websocket client for integration tests.
 * It deliberately covers only namespace connect, event ACKs and server events,
 * keeping the backend test independent from a sibling workspace client package.
 */
class SocketIoWireClient {
  private socket: WireWebSocket | null = null;
  private nextAckId = 1;
  private readonly ackWaiters = new Map<number, AckWaiter>();
  private readonly eventHandlers = new Map<string, Set<(payload: unknown) => void>>();
  private connectResolve: (() => void) | null = null;
  private connectReject: ((error: Error) => void) | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;

  constructor(private readonly url: string, private readonly namespace: string = NAMESPACE) {}

  connect(token: string): Promise<void> {
    const WebSocketCtor = (
      globalThis as unknown as { WebSocket: WireWebSocketConstructor }
    ).WebSocket;
    if (!WebSocketCtor) {
      return Promise.reject(new Error('Node WebSocket is unavailable'));
    }

    return new Promise<void>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
      this.connectTimer = setTimeout(() => {
        this.failConnect(new Error('Timed out connecting Socket.IO test client'));
      }, 3_000);

      const socket = new WebSocketCtor(this.url);
      this.socket = socket;
      socket.onmessage = (event) => this.handleTransportMessage(String(event.data), token);
      socket.onerror = () => this.failConnect(new Error('Socket.IO test websocket failed'));
      socket.onclose = (event) => {
        if (!this.intentionalClose) {
          const error = new Error(
            `Socket.IO test websocket closed unexpectedly (${event.code} ${event.reason})`,
          );
          this.failConnect(error);
          this.rejectOutstandingAcks(error);
        }
      };
    });
  }

  emitWithAck<T>(event: string, payload: unknown): Promise<T> {
    const socket = this.requireSocket();
    const ackId = this.nextAckId++;
    const packet = `42${this.namespace},${ackId}${JSON.stringify([event, payload])}`;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ackWaiters.delete(ackId);
        reject(new Error(`Timed out waiting for ${event} ACK`));
      }, 3_000);
      this.ackWaiters.set(ackId, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      socket.send(packet);
    });
  }

  on<T>(event: string, handler: (payload: T) => void): () => void {
    const wrapped = (payload: unknown): void => handler(payload as T);
    const handlers = this.eventHandlers.get(event) ?? new Set<(payload: unknown) => void>();
    handlers.add(wrapped);
    this.eventHandlers.set(event, handlers);
    return () => handlers.delete(wrapped);
  }

  async close(): Promise<void> {
    this.intentionalClose = true;
    this.clearConnectTimer();
    this.rejectOutstandingAcks(new Error('Socket.IO test client closed'));
    const socket = this.socket;
    if (!socket) return;
    if (socket.readyState !== 3) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Socket.IO transport close timeout')), 5_000);
        socket.onclose = () => { clearTimeout(timer); resolve(); };
        if (socket.readyState < 2) socket.close();
      });
    }
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    this.socket = null;
  }

  private handleTransportMessage(raw: string, token: string): void {
    for (const frame of raw.split('\x1e')) {
      if (frame === '2') {
        this.requireSocket().send('3');
        continue;
      }
      if (frame.startsWith('0')) {
        this.requireSocket().send(`40${this.namespace},${JSON.stringify({ token })}`);
        continue;
      }
      if (!frame.startsWith('4')) continue;
      this.handleSocketIoPacket(frame.slice(1));
    }
  }

  private handleSocketIoPacket(packet: string): void {
    const connectPrefix = `0${this.namespace},`;
    if (packet.startsWith(connectPrefix)) {
      this.clearConnectTimer();
      const resolve = this.connectResolve;
      this.connectResolve = null;
      this.connectReject = null;
      resolve?.();
      return;
    }

    const connectErrorPrefix = `4${this.namespace},`;
    if (packet.startsWith(connectErrorPrefix)) {
      this.failConnect(new Error(`Socket.IO namespace connect failed: ${packet}`));
      return;
    }

    const ackPrefix = `3${this.namespace},`;
    if (packet.startsWith(ackPrefix)) {
      this.handleAck(packet.slice(ackPrefix.length));
      return;
    }

    const eventPrefix = `2${this.namespace},`;
    if (packet.startsWith(eventPrefix)) {
      this.handleEvent(packet.slice(eventPrefix.length));
    }
  }

  private handleAck(body: string): void {
    const match = /^(\d+)(\[.*\])$/s.exec(body);
    if (!match) return;
    const ackId = Number(match[1]);
    const payload = this.parseArray(match[2]);
    const waiter = this.ackWaiters.get(ackId);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    this.ackWaiters.delete(ackId);
    waiter.resolve(payload[0]);
  }

  private handleEvent(body: string): void {
    const payload = this.parseArray(body);
    const event = payload[0];
    if (typeof event !== 'string') return;
    if (event === 'exception') {
      this.rejectOutstandingAcks(new Error('Socket.IO server emitted an exception while awaiting acknowledgement'));
    }
    const handlers = this.eventHandlers.get(event);
    if (!handlers) return;
    for (const handler of handlers) handler(payload[1]);
  }

  private parseArray(value: string | undefined): unknown[] {
    if (!value) return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  }

  private requireSocket(): WireWebSocket {
    if (!this.socket) throw new Error('Socket.IO test client is not connected');
    return this.socket;
  }

  private failConnect(error: Error): void {
    this.clearConnectTimer();
    const reject = this.connectReject;
    this.connectResolve = null;
    this.connectReject = null;
    reject?.(error);
  }

  private clearConnectTimer(): void {
    if (!this.connectTimer) return;
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }

  private rejectOutstandingAcks(error: Error): void {
    for (const waiter of this.ackWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.ackWaiters.clear();
  }
}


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
  && process.env.REDIS_URL==='redis://127.0.0.1:6379/15'
  && process.env.ACCOUNT_DELETION_REQUIRE_WORKER==='true'
  && process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB==='true'
  && safeDb(process.env.MODERATION_DATABASE_URL,'nexus_staging_moderator')
  && safeDb(process.env.ID_REVIEW_DATABASE_URL,'nexus_staging_id_reviewer')
  && safeDb(process.env.VERIFICATION_DATABASE_URL,'nexus_staging_verification_worker');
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
  let security:SecurityDataSources;
  let redis:Redis|undefined;
  const redisClients:Redis[]=[];
  let origin:string;
  const clients:SocketIoWireClient[]=[];
  const mediaCleanup=jest.fn(async()=>0);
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
    const moduleRef=await Test.createTestingModule({imports:[AppModule]})
      .overrideProvider(REDIS_CLIENT).useValue(redis)
      .overrideProvider(S3Service).useValue({deleteUserObjects:mediaCleanup,mediaReadUrl:jest.fn(async(url:string)=>url),uploadVerificationBuffer:jest.fn(async(id:string,kind:string)=>'qa-fixture/'+id+'/'+kind),verificationReadUrl:jest.fn(async(key:string)=>'https://example.invalid/'+key),deleteObjectsByKeys:jest.fn(async()=>undefined)})
      .compile();
    app=moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true}));
    await app.listen(0,'127.0.0.1');
    const address=(app.getHttpServer() as {address():AddressInfo|string|null}).address();
    if(!address||typeof address==='string')throw new Error('Expected loopback HTTP address');
    origin='http://127.0.0.1:'+address.port;
    db=moduleRef.get<DataSource>(getDataSourceToken());
    security=moduleRef.get(SecurityDataSources);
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
      delete process.env.ADMIN_USER_IDS;
      delete process.env.MODERATOR_USER_IDS;
      delete process.env.ID_REVIEWER_USER_IDS;
      await sleep(50);
      // Aggregate resource types only: never URLs, credentials or user data.
      process.stdout.write('Gate 2.3D teardown resources: '+JSON.stringify(process.getActiveResourcesInfo().sort())+'\n');
    }
  });

  async function request<T>(method:string,path:string,status:number,token?:string,body?:object):Promise<T>{
    // Use an explicitly non-pooled local HTTP connection, so test-owned
    // keep-alive sockets cannot keep the Jest child alive after app.close().
    const payload=body?JSON.stringify(body):undefined;
    const response=await new Promise<{status:number;body:string}>((resolve,reject)=>{
      const req=httpRequest(origin+'/api/v1'+path,{method,agent:false,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...(payload?{'content-length':Buffer.byteLength(payload)}:{})}},res=>{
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
    const [dm]=await db.query<Array<{id:string}>>("INSERT INTO conversations(participant_ids,status,initiated_by) VALUES($1::uuid[],'accepted',$2) RETURNING id",[[a.user.id,b.user.id].sort(),a.user.id]);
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
    await db.query("INSERT INTO waves(from_user_id,to_user_id,conversation_id) VALUES($1,$2,$3)",[a.user.id,b.user.id,dm!.id]);
    process.env.ADMIN_USER_IDS=a.user.id;
    process.env.MODERATOR_USER_IDS=outsider.user.id;
    process.env.ID_REVIEWER_USER_IDS=a.user.id;
    // Legacy administrator and reviewer identities must not gain moderation access.
    await request('GET','/admin/content-reports',403,at);
    await request('GET','/admin/verifications/pending',403,ct);
    const moderator=await security.get(db,'moderator');
    expect((await moderator.query("SELECT session_user::text AS login"))[0].login).toBe('nexus_staging_moderator');
    await request('POST','/reports',201,bt,{targetType:'user',targetId:a.user.id,reason:'spam'});
    await request('POST','/reports',201,bt,{targetType:'user',targetId:a.user.id,reason:'spam'});
    await request('GET','/admin/content-reports',403,bt);
    const queue=await request<{items:Array<{id:string;reporterId:string;targetId:string;status:string}>}>('GET','/admin/content-reports',200,ct);
    const reports=queue.items.filter(item=>item.reporterId===b.user.id&&item.targetId===a.user.id);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.status).toBe('open');
    await request('POST','/admin/content-reports/'+reports[0]!.id+'/decide',403,bt,{decision:'dismiss'});
    await request('POST','/admin/content-reports/'+reports[0]!.id+'/decide',201,ct,{decision:'review',note:'synthetic review'});
    await request('POST','/reports',201,bt,{targetType:'user',targetId:a.user.id,reason:'spam'});
    expect((await moderator.query("SELECT status,reason FROM content_abuse_reports WHERE id=$1",[reports[0]!.id]))[0]).toEqual({status:'reviewed',reason:'spam'});
    // Synthetic review setup; report queue and hide execute through real HTTP.
    const [review]=await db.query<Array<{id:string}>>("INSERT INTO event_reviews(event_id,user_id,rating,tags,comment) VALUES($1,$2,5,ARRAY['welcoming'],'synthetic') RETURNING id",[event.id,b.user.id]);
    await db.query("INSERT INTO event_review_reports(review_id,reporter_id,reason) VALUES($1,$2,'spam')",[review!.id,outsider.user.id]);
    await request('GET','/admin/event-reviews/reports',403,bt);
    await request('GET','/admin/event-reviews/reports',403,at);
    const reviewQueue=await request<{items:Array<{reviewId:string}>}>('GET','/admin/event-reviews/reports',200,ct);
    expect(reviewQueue.items.map(item=>item.reviewId)).toContain(review!.id);
    await request('POST','/admin/event-reviews/'+event.id+'/'+review!.id+'/hide',201,ct);
    expect((await db.query('SELECT hidden_at FROM event_reviews WHERE id=$1',[review!.id]))[0].hidden_at).not.toBeNull();
    // Development-only OTPs; no provider credentials.
    await request('POST','/verification/email/start',200,bt);
    await request('POST','/verification/email/check',200,bt,{code:'000000'});
    const fixturePhone='+12025550123';
    await request('POST','/verification/phone/start',200,bt,{phone:fixturePhone});
    await request('POST','/verification/phone/check',200,bt,{phone:fixturePhone,code:'000000'});
    expect((await db.query('SELECT verification_level FROM users WHERE id=$1',[b.user.id]))[0].verification_level).toBe('phone');
    const reviewer=await security.get(db,'reviewer');
    const writer=await security.get(db,'verification');
    expect((await reviewer.query("SELECT session_user::text AS login"))[0].login).toBe('nexus_staging_id_reviewer');
    expect((await writer.query("SELECT session_user::text AS login"))[0].login).toBe('nexus_staging_verification_worker');
    const gateway=app!.get(IdVerificationGateway);
    const allowedAdmin=new SocketIoWireClient(socketUrl,'/admin');
    const deniedAdmin=new SocketIoWireClient(socketUrl,'/admin');
    clients.push(allowedAdmin,deniedAdmin);
    await allowedAdmin.connect(at);
    // Socket.IO may acknowledge the namespace before the async authorization hook.
    await deniedAdmin.connect(ct).catch(()=>undefined);
    for(let attempt=0;attempt<50;attempt++){
      if((await gateway.server.in('admins').fetchSockets()).length===1)break;
      await sleep(20);
    }
    const admitted=await gateway.server.in('admins').fetchSockets();
    expect(admitted).toHaveLength(1);
    expect(admitted[0]!.data.reviewerSession.sub).toBe(a.user.id);
    const updates:unknown[]=[];
    allowedAdmin.on('verification:updated',event=>updates.push(event));
    const media={selfie:'YQ==',selfieContentType:'image/jpeg',idFront:'Yg==',idFrontContentType:'image/jpeg'};
    const submitted=await request<{status:string;verificationId:string}>('POST','/verification/id/submit',201,bt,media);
    expect(submitted.status).toBe('pending');
    for(let attempt=0;attempt<50&&updates.length===0;attempt++)await sleep(20);
    expect(updates).toContainEqual(expect.objectContaining({id:submitted.verificationId,status:'pending'}));
    const verification={id:submitted.verificationId};
    expect((await reviewer.query('SELECT status,reviewed_by FROM user_id_verifications WHERE id=$1',[verification.id]))[0]).toEqual({status:'pending',reviewed_by:null});
    await request('GET','/admin/verifications/pending',403,bt);
    await request('GET','/admin/verifications/pending',200,at);
    await request('GET','/admin/verifications/pending/'+b.user.id,200,at);
    const decide='/admin/verifications/pending/'+b.user.id+'/decide';
    await request('POST',decide,403,bt,{decision:'approved'});
    await request('POST',decide,403,ct,{decision:'approved'});
    const approval=await request<{status:string;verificationId:string}>('POST',decide,201,at,{decision:'approved'});
    expect(approval).toEqual({status:'verified',verificationId:verification.id});
    const [approvedRow]=await reviewer.query<Array<{status:string;reviewed_at:Date;reviewed_by:string;rejection_reason:string|null}>>('SELECT status,reviewed_at,reviewed_by,rejection_reason FROM user_id_verifications WHERE id=$1',[verification.id]);
    expect(approvedRow).toMatchObject({status:'verified',reviewed_by:a.user.id,rejection_reason:null});
    expect(await request('POST',decide,201,at,{decision:'approved'})).toEqual(approval);
    await request('POST',decide,409,at,{decision:'rejected',reason:'synthetic'});
    expect((await reviewer.query('SELECT status,reviewed_at,reviewed_by,rejection_reason FROM user_id_verifications WHERE id=$1',[verification.id]))[0]).toEqual(approvedRow);
    expect((await db.query('SELECT id_verification_status,verification_level FROM users WHERE id=$1',[b.user.id]))[0]).toEqual({id_verification_status:'verified',verification_level:'id'});
    delete process.env.ID_REVIEWER_USER_IDS;
    await gateway.emitVerificationUpdate({id:verification.id,userId:b.user.id,status:'verified'});
    expect(await gateway.server.in('admins').fetchSockets()).toHaveLength(0);
    await request('GET','/admin/verifications/pending',403,at);
    process.env.ID_REVIEWER_USER_IDS=a.user.id;
    const secondSubmission=await request<{verificationId:string}>('POST','/verification/id/submit',201,ct,media);
    await request('POST','/admin/verifications/pending/'+outsider.user.id+'/decide',201,at,{decision:'rejected',reason:'synthetic'});
    expect((await reviewer.query('SELECT status,rejection_reason FROM user_id_verifications WHERE id=$1',[secondSubmission.verificationId]))[0]).toEqual({status:'rejected',rejection_reason:'synthetic'});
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
    await request('DELETE','/users/me',204,at,{confirm:'DELETE',password});
    expect(mediaCleanup).toHaveBeenCalledWith(a.user.id);
    expect((await db.query('SELECT id FROM users WHERE id=$1',[a.user.id])).length).toBe(0);
    expect((await db.query('SELECT id FROM users WHERE id=$1',[b.user.id])).length).toBe(1);
    expect((await db.query('SELECT id FROM conversations WHERE id=$1',[dm!.id])).length).toBe(0);
    expect((await reviewer.query('SELECT reviewed_by,status FROM user_id_verifications WHERE id=$1',[verification.id]))[0]).toEqual({reviewed_by:null,status:'verified'});
    expect((await db.query('SELECT id FROM analytics_events WHERE subject_hash=$1',[hash])).length).toBe(0);
    expect((await db.query('SELECT user_id FROM analytics_subjects WHERE user_id=$1',[a.user.id])).length).toBe(0);
    await request('GET','/worlds',401,at);
  });
});
