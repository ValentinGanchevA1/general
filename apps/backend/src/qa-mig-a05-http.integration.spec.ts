/** Focused candidate HTTP integration, not the historical full AppModule gate. */
import type { AddressInfo } from 'node:net';
import { request as httpRequest } from 'node:http';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import Redis from 'ioredis';
import { REDIS_CLIENT } from './config/redis.provider';
import { JwtStrategy } from './modules/auth/jwt.strategy';
import { JwtAuthGuard } from './modules/auth/jwt-auth.guard';
import { UgcTermsAcceptanceGuard } from './modules/auth/ugc-terms-acceptance.guard';
import { PasswordResetMailer } from './modules/auth/password-reset-mailer';
import { SessionRevocationNotifier } from './modules/auth/session-revocation-notifier';
import { UsersController } from './modules/users/users.controller';
import { UsersService } from './modules/users/users.service';
import { AccountDeletionWorker } from './modules/users/account-deletion-worker';
import { assertWorkerSessionTls, resolveWorkerPostgresConnection } from './modules/users/worker-session-tls';
import { DeletionChallengeService } from './modules/users/deletion-challenge.service';
import { PresenceService } from './modules/presence/presence.service';
import { MessagingService } from './modules/messaging/messaging.service';
import { BlocksService } from './modules/blocks/blocks.service';
import { S3Service } from './common/s3.service';

function safeUrl(raw: string|undefined, user: string, worker=false):boolean{
  try {
    const u=new URL(raw??'');
    return u.protocol==='postgresql:'&&u.hostname==='127.0.0.1'&&u.port==='5432'
      &&u.pathname==='/nexa_qa_bootstrap'&&u.username===user&&Boolean(u.password)&&!u.hash
      &&u.search===(worker?'?sslmode=require':'');
  }catch{return false;}
}
const optedIn=process.env.NEXUS_MIG_A05_HTTP_DISPOSABLE==='1';
const safe=optedIn&&process.env.GITHUB_ACTIONS==='true'&&process.env.NODE_ENV==='test'
  &&safeUrl(process.env.DATABASE_URL,'nexus_staging_runtime')
  &&safeUrl(process.env.ACCOUNT_DELETION_DATABASE_URL,'nexus_staging_deletion_worker',true)
  &&process.env.ACCOUNT_DELETION_REQUIRE_WORKER==='true'
  &&process.env.REDIS_URL==='redis://127.0.0.1:6379/15'
  &&process.env.SENDGRID_API_KEY==='disposable-mail-transport-disabled'
  &&process.env.SENDGRID_FROM_EMAIL==='qa-recovery@example.invalid'
  &&/^[0-9a-f]{64}$/.test(process.env.PASSWORD_RESET_SECRET??'')
  &&/^[0-9a-f]{96}$/.test(process.env.JWT_SECRET??'')
  &&/^[0-9a-f]{64}$/.test(process.env.NEXUS_QA_HTTP_PASSWORD??'')
  &&Boolean(process.env.DATABASE_SSL_CA_PEM)&&!process.env.NODE_TLS_REJECT_UNAUTHORIZED;
if(optedIn&&!safe)throw new Error('Candidate HTTP gate refuses non-disposable configuration');
const suite=safe?describe:describe.skip;
type Subject={id:string;email:string;auth_version:number};
type Fixtures=Record<'password'|'recent'|'challenge'|'fault'|'peer',Subject>;
jest.setTimeout(60000);

suite('MIG-A05.4-B3 focused candidate HTTP deletion',()=>{
  let app:INestApplication|undefined;
  let db:DataSource|undefined;
  let redis:Redis|undefined;
  let origin:string;
  let fixtures:Fixtures;
  const codes=new Map<string,string>();
  const media=jest.fn(async(_userId:string)=>0);
  const offline=jest.fn(async(_userId:string)=>undefined);
  const revoked=jest.fn((_id:string)=>undefined);
  let unsubscribe:(()=>void)|undefined;
  beforeAll(async()=>{
    fixtures=JSON.parse(process.env.NEXUS_QA_HTTP_SUBJECTS??'{}') as Fixtures;
    for(const key of ['password','recent','challenge','fault','peer'] as const){
      const f=fixtures[key];
      if(!f||!/^[a-f0-9-]{36}$/.test(f.id)||!f.email.endsWith('@example.invalid')||!Number.isInteger(f.auth_version)){
        throw new Error('Invalid synthetic fixture');
      }
    }
    const raw=process.env.DATABASE_URL!;
    const tlsConfiguration={raw,strict:true,nodeEnv:'test',ca:process.env.DATABASE_SSL_CA_PEM,tlsOverride:undefined};
    db=new DataSource({type:'postgres',...resolveWorkerPostgresConnection(tlsConfiguration),entities:[],synchronize:false});
    await db.initialize();
    const runtimeRunner=db.createQueryRunner();
    try{
      await runtimeRunner.connect();
      await assertWorkerSessionTls(runtimeRunner,tlsConfiguration);
    }finally{await runtimeRunner.release();}
    expect(await db.query("SELECT current_user::text AS role,current_database() AS db,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls"))
      .toEqual([{role:'nexus_staging_runtime',db:'nexa_qa_bootstrap',tls:true}]);
    await expect(db.query('DELETE FROM public.users WHERE false')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('SELECT user_id FROM public.account_cleanup_outbox')).rejects.toMatchObject({code:'42501'});
    await expect(db.query('SELECT public.delete_account_atomic(gen_random_uuid(),NULL,0)')).rejects.toMatchObject({code:'42501'});
    redis=new Redis(process.env.REDIS_URL!,{maxRetriesPerRequest:1,connectTimeout:5000});
    await redis.ping();
    const mailer=new PasswordResetMailer();
    jest.spyOn(mailer,'send').mockImplementation(async(email,code,purpose)=>{
      if(purpose!=='account-deletion')throw new Error('Unexpected mock mail purpose');
      codes.set(email,code);
    });
    const moduleRef=await Test.createTestingModule({
      imports:[PassportModule.register({defaultStrategy:'jwt'})],
      controllers:[UsersController],
      providers:[JwtStrategy,JwtAuthGuard,UgcTermsAcceptanceGuard,UsersService,AccountDeletionWorker,
        DeletionChallengeService,SessionRevocationNotifier,
        {provide:getDataSourceToken(),useValue:db},{provide:REDIS_CLIENT,useValue:redis},
        {provide:PasswordResetMailer,useValue:mailer},{provide:S3Service,useValue:{deleteUserObjects:media}},
        {provide:PresenceService,useValue:{markOffline:offline}},{provide:MessagingService,useValue:{}},
        {provide:BlocksService,useValue:{}}],
    }).compile();
    unsubscribe=moduleRef.get(SessionRevocationNotifier).subscribe(revoked);
    app=moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true}));
    await app.listen(0,'127.0.0.1');
    const address=(app.getHttpServer() as {address():AddressInfo|string|null}).address();
    if(!address||typeof address==='string')throw new Error('Missing loopback server');
    origin='http://127.0.0.1:'+address.port;
  });
  afterAll(async()=>{
    unsubscribe?.();
    try {if(app)await app.close();}
    finally{
      redis?.disconnect();
      if(db?.isInitialized)await db.destroy();
    }
  });
  function token(subject:Subject,recent=false):string{
    return new JwtService().sign({sub:subject.id,email:subject.email,auth_version:subject.auth_version,
      ...(recent?{auth_time:Math.floor(Date.now()/1000)}:{})},{secret:process.env.JWT_SECRET!,expiresIn:'5m'});
  }
  async function send(method:string,path:string,expected:number,bearer?:string,body?:object):Promise<Record<string,unknown>>{
    const payload=body?JSON.stringify(body):undefined;
    const response=await new Promise<{status:number;body:string}>((resolve,reject)=>{
      const req=httpRequest(origin+'/api/v1'+path,{method,agent:false,headers:{'content-type':'application/json',
        ...(bearer?{authorization:'Bearer '+bearer}:{}),...(payload?{'content-length':Buffer.byteLength(payload)}:{})}},res=>{
        let text='';res.setEncoding('utf8');res.on('data',(chunk:string)=>{text+=chunk;});
        res.on('end',()=>resolve({status:res.statusCode??0,body:text}));res.on('error',reject);
      });
      req.on('error',reject);req.setTimeout(15000,()=>req.destroy(new Error('Candidate request timed out')));req.end(payload);
    });
    expect(response.status).toBe(expected);
    if(expected===204){expect(response.body).toBe('');return {};}
    return JSON.parse(response.body) as Record<string,unknown>;
  }
  it('rejects unauthorized and malformed requests, wrong password; deletes with correct password and revokes JWT',async()=>{
    const s=fixtures.password,t=token(s);
    await send('DELETE','/users/me',401,undefined,{confirm:'DELETE'});
    await send('DELETE','/users/me',400,t,{confirm:'INVALID'});
    expect((await send('DELETE','/users/me',401,t,{confirm:'DELETE',password:'incorrect'})).code).toBe('account.password_mismatch');
    await send('DELETE','/users/me',204,t,{confirm:'DELETE',password:process.env.NEXUS_QA_HTTP_PASSWORD});
    await send('DELETE','/users/me',401,t,{confirm:'DELETE',password:process.env.NEXUS_QA_HTTP_PASSWORD});
    expect(media).toHaveBeenCalledWith(s.id);expect(revoked).toHaveBeenCalledWith(s.id);
  });
  it('requires recent auth or a challenge, then deletes a recently authenticated passwordless account',async()=>{
    const s=fixtures.recent;
    expect((await send('DELETE','/users/me',401,token(s),{confirm:'DELETE'})).code).toBe('account.recent_auth_required');
    await send('DELETE','/users/me',204,token(s,true),{confirm:'DELETE'});
    expect(offline).toHaveBeenCalledWith(s.id);expect(revoked).toHaveBeenCalledWith(s.id);
  });
  it('uses actual Redis challenge and mock delivery; rejects wrong code, then consumes once',async()=>{
    const s=fixtures.challenge,t=token(s);
    const issued=await send('POST','/users/me/deletion-challenge',201,t);
    const code=codes.get(s.email);
    expect(code).toMatch(/^\d{8}$/);
    const wrong=code==='00000000'?'11111111':'00000000';
    expect((await send('DELETE','/users/me',401,t,{confirm:'DELETE',challengeId:issued.challengeId,deletionCode:wrong})).code)
      .toBe('account.recent_auth_required');
    await send('DELETE','/users/me',204,t,{confirm:'DELETE',challengeId:issued.challengeId,deletionCode:code});
    expect(await redis!.exists('account:delete:{'+s.id+'}:challenge')).toBe(0);
    await send('DELETE','/users/me',401,t,{confirm:'DELETE',challengeId:issued.challengeId,deletionCode:code});
  });
  it('redacts uncertain SQL rollback and does not invoke post-commit providers',async()=>{
    const s=fixtures.fault;
    const failure=await send('DELETE','/users/me',500,token(s,true),{confirm:'DELETE'});
    expect(failure.code).toBe('account.deletion_uncertain');
    expect(JSON.stringify(failure)).not.toContain('QA injected');
    expect(media).not.toHaveBeenCalledWith(s.id);
    expect(offline).not.toHaveBeenCalledWith(s.id);
    expect(revoked).not.toHaveBeenCalledWith(s.id);
    expect(media).toHaveBeenCalledTimes(3);
    expect(offline).toHaveBeenCalledTimes(3);
    expect(revoked).toHaveBeenCalledTimes(3);
  });
});
