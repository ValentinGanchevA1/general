'use strict';
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {join}=require('node:path');
const bcrypt=require('bcrypt');

async function verifyHttp(admin,workerUrl,certificates){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_MIG_A04_DISPOSABLE,'1');
  assert.equal(admin.host,'127.0.0.1');
  assert.equal(admin.database,'nexa_qa_bootstrap');
  assert.equal(admin.user,'nexa_qa');
  assert.equal(workerUrl.hostname,'127.0.0.1');
  assert.equal(workerUrl.port,'5432');
  assert.equal(workerUrl.pathname,'/nexa_qa_bootstrap');
  assert.equal(workerUrl.username,'nexus_staging_deletion_worker');
  const role='nexus_staging_runtime';
  const password=randomBytes(32).toString('hex');
  const runtimeUrl=new URL(workerUrl);
  runtimeUrl.username=role;runtimeUrl.password=password;
  const secureWorker=new URL(workerUrl);secureWorker.searchParams.set('sslmode','require');
  await admin.query("CREATE ROLE "+role+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
  try{
    await admin.query(`
      GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_staging_runtime;
      GRANT USAGE ON SCHEMA public, extensions TO nexus_staging_runtime;
      GRANT SELECT(id,email,password_hash,auth_version,deleted_at,email_verified_at) ON public.users TO nexus_staging_runtime;
      CREATE FUNCTION public.qa_mig_a05_http_fault() RETURNS trigger
        LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $qa$
        BEGIN
          IF OLD.display_name='QA HTTP Fault' THEN RAISE EXCEPTION 'QA injected HTTP deletion failure'; END IF;
          RETURN OLD;
        END; $qa$;
      REVOKE ALL ON FUNCTION public.qa_mig_a05_http_fault() FROM PUBLIC;
      CREATE TRIGGER qa_mig_a05_http_fault AFTER DELETE ON public.users
        FOR EACH ROW EXECUTE FUNCTION public.qa_mig_a05_http_fault();
    `);
    const fixturePassword=randomBytes(32).toString('hex');
    const hash=await bcrypt.hash(fixturePassword,10);
    const fixture=async(name,passwordHash=null)=>(await admin.query(
      "INSERT INTO public.users(email,display_name,visibility,date_of_birth,email_verified_at,password_hash) VALUES($1,$2,'private','1990-01-01',now(),$3) RETURNING id,email,auth_version",
      ['qa-'+randomUUID()+'@example.invalid',name,passwordHash])).rows[0];
    const fixtures={password:await fixture('QA HTTP Password',hash),recent:await fixture('QA HTTP Recent'),
      challenge:await fixture('QA HTTP Challenge'),fault:await fixture('QA HTTP Fault'),peer:await fixture('QA HTTP Peer')};
    const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',GITHUB_ACTIONS:'true',NODE_ENV:'test',
      NEXUS_MIG_A05_HTTP_DISPOSABLE:'1',DATABASE_URL:runtimeUrl.href,ACCOUNT_DELETION_DATABASE_URL:secureWorker.href,
      ACCOUNT_DELETION_REQUIRE_WORKER:'true',DATABASE_SSL_CA_PEM:certificates.trusted,
      REDIS_URL:'redis://127.0.0.1:6379/15',JWT_SECRET:randomBytes(48).toString('hex'),
      PASSWORD_RESET_SECRET:randomBytes(32).toString('hex'),SENDGRID_API_KEY:'disposable-mail-transport-disabled',
      SENDGRID_FROM_EMAIL:'qa-recovery@example.invalid',NEXUS_QA_HTTP_SUBJECTS:JSON.stringify(fixtures),
      NEXUS_QA_HTTP_PASSWORD:fixturePassword};
    const result=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--detectOpenHandles',
      '--runTestsByPath','src/qa-mig-a05-http.integration.spec.ts'],{cwd:join(__dirname,'..'),env,stdio:'inherit',timeout:120000});
    if(result.error||result.status!==0)throw new Error('Candidate HTTP gate failed');
    for(const [name,subject] of Object.entries(fixtures)){
      const deleted=['password','recent','challenge'].includes(name);
      const users=await admin.query('SELECT id FROM public.users WHERE id=$1',[subject.id]);
      const queue=await admin.query('SELECT user_id,status FROM public.account_cleanup_outbox WHERE user_id=$1',[subject.id]);
      assert.equal(users.rowCount,deleted?0:1);
      assert.deepEqual(queue.rows,deleted?[{user_id:subject.id,status:'queued'}]:[]);
    }
    console.log(JSON.stringify({gate:'MIG-A05.4-B3-http',realNestRoute:true,realJwtGuard:true,
      realUsersService:true,realWorker:true,verifiedWorkerTls:true,realRedisChallenge:true,
      committedDeletes:3,rollbackAndUnaffectedPeer:true,oneOutboxPerDelete:true,
      externalProviderCalls:0,disposition:'DISPOSABLE_FOCUSED_MODULE_ONLY'}));
  }finally{
    await admin.query('DROP TRIGGER IF EXISTS qa_mig_a05_http_fault ON public.users; DROP FUNCTION IF EXISTS public.qa_mig_a05_http_fault();');
    await admin.query('DROP OWNED BY '+role+'; DROP ROLE '+role);
  }
}
module.exports={verifyHttp};