import { DataSource } from 'typeorm';
import { AccountDeletionWorker } from './modules/users/account-deletion-worker';
import { assertWorkerSessionTls, resolveWorkerPostgresConnection } from './modules/users/worker-session-tls';

function fixture(raw:string|undefined,role:string):boolean{
  try {
    const u=new URL(raw??'');
    return u.protocol==='postgresql:'&&u.hostname==='127.0.0.1'&&u.port==='5432'
      &&u.pathname==='/nexa_qa_bootstrap'&&u.username===role&&Boolean(u.password)&&!u.search&&!u.hash;
  }catch{return false;}
}
const optedIn=process.env.NEXUS_MIG_A05_HELD_DISPOSABLE==='1';
const safe=optedIn&&process.env.GITHUB_ACTIONS==='true'&&process.env.NODE_ENV==='test'
  &&fixture(process.env.DATABASE_URL,'nexus_staging_runtime')
  &&fixture(process.env.ACCOUNT_DELETION_DATABASE_URL,'nexus_staging_deletion_worker')
  &&process.env.ACCOUNT_DELETION_REQUIRE_WORKER==='true'&&Boolean(process.env.DATABASE_SSL_CA_PEM)
  &&!process.env.NODE_TLS_REJECT_UNAUTHORIZED;
if(optedIn&&!safe)throw new Error('Held worker refuses non-disposable configuration');
const suite=safe?describe:describe.skip;
suite('MIG-A05.4-B4 held schema fails closed',()=>{
  it('authenticates real TLS but refuses a configured worker without the 0081 capability',async()=>{
    const subject=JSON.parse(process.env.NEXUS_QA_HELD_SUBJECT??'{}') as {id:string;auth_version:number};
    if(!/^[a-f0-9-]{36}$/.test(subject.id)||!Number.isInteger(subject.auth_version))throw new Error('Invalid synthetic subject');
    const config={raw:process.env.ACCOUNT_DELETION_DATABASE_URL!,strict:true,nodeEnv:'test',
      ca:process.env.DATABASE_SSL_CA_PEM,tlsOverride:undefined};
    const db=new DataSource({type:'postgres',...resolveWorkerPostgresConnection(config),entities:[],synchronize:false});
    const fallback=jest.fn();
    const actual=new AccountDeletionWorker({createQueryRunner:fallback} as unknown as DataSource);
    try{
      await db.initialize();
      const runner=db.createQueryRunner();
      try{
        await runner.connect();
        await assertWorkerSessionTls(runner,config);
        expect(await runner.query("SELECT current_user::text AS role,session_user::text AS login,to_regprocedure('public.delete_account_atomic(uuid,text,integer)') IS NULL AS absent"))
          .toEqual([{role:'nexus_staging_deletion_worker',login:'nexus_staging_deletion_worker',absent:true}]);
        expect(await runner.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).toEqual([{id:subject.id}]);
      }finally{await runner.release();}
      await expect(actual.delete(subject.id,{password_hash:null,auth_version:subject.auth_version})).rejects.toMatchObject({status:503});
      expect(fallback).not.toHaveBeenCalled();
    }finally{
      try{await actual.onModuleDestroy();}finally{if(db.isInitialized)await db.destroy();}
    }
  },20000);
});
