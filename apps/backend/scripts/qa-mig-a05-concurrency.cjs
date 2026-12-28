'use strict';

// Candidate counterpart to historical INF-09C.7. Never grant relation access
// to the worker or change the historical 74-migration test baseline.
const assert = require('node:assert/strict');
const {randomBytes,randomUUID} = require('node:crypto');
const {checkServerIdentity} = require('node:tls');
const {setTimeout: sleep} = require('node:timers/promises');
const {Client} = require('pg');
const {DataSource} = require('typeorm');
const {executeDeletionCapability} = require('../.mig-a05-build/modules/users/account-deletion-capability');

async function verifyConcurrency(admin, workerUrl, certificates) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_MIG_A04_DISPOSABLE,'1');
  assert.equal(admin.host,'127.0.0.1');
  assert.equal(admin.database,'nexa_qa_bootstrap');
  assert.equal(admin.user,'nexa_qa');
  assert.equal(workerUrl.hostname,'127.0.0.1');
  assert.equal(workerUrl.port,'5432');
  assert.equal(workerUrl.pathname,'/nexa_qa_bootstrap');
  assert.equal(workerUrl.username,'nexus_staging_deletion_worker');
  const role='nexus_qa_mig_a05_wave_writer';
  const password=randomBytes(32).toString('hex');
  const writerUrl=new URL(workerUrl);
  writerUrl.username=role;
  writerUrl.password=password;
  const ssl={ca:certificates.trusted,rejectUnauthorized:true,
    checkServerIdentity:(_host,cert)=>checkServerIdentity('127.0.0.1',cert)};
  await admin.query("CREATE ROLE "+role+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
  try {
    await admin.query(`
      GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_qa_mig_a05_wave_writer;
      GRANT USAGE ON SCHEMA public, extensions TO nexus_qa_mig_a05_wave_writer;
      GRANT SELECT(id,conversation_id), INSERT(from_user_id,to_user_id,conversation_id),
        UPDATE(conversation_id) ON public.waves TO nexus_qa_mig_a05_wave_writer;
      CREATE FUNCTION public.qa_mig_a05_reject_delete() RETURNS trigger
        LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $qa$
        BEGIN
          IF OLD.display_name='QA Rollback Fault' THEN RAISE EXCEPTION 'QA injected deletion failure'; END IF;
          RETURN OLD;
        END; $qa$;
      REVOKE ALL ON FUNCTION public.qa_mig_a05_reject_delete() FROM PUBLIC;
      CREATE TRIGGER qa_mig_a05_reject_delete AFTER DELETE ON public.users
        FOR EACH ROW EXECUTE FUNCTION public.qa_mig_a05_reject_delete();
    `);
    const fixture=async name => (await admin.query(
      "INSERT INTO public.users(email,display_name,visibility,date_of_birth) VALUES($1,$2,'private','1990-01-01') RETURNING id,auth_version",
      ['qa-'+randomUUID()+'@example.invalid',name])).rows[0];
    const state=async (subject,dm) => {
      const [users,conversations,waves,outbox]=await Promise.all([
        admin.query('SELECT id FROM public.users WHERE id=$1',[subject]),
        admin.query('SELECT id FROM public.conversations WHERE id=$1',[dm]),
        admin.query('SELECT id FROM public.waves WHERE conversation_id=$1',[dm]),
        admin.query('SELECT user_id,status FROM public.account_cleanup_outbox WHERE user_id=$1',[subject]),
      ]);
      return {users:users.rowCount,conversations:conversations.rowCount,waves:waves.rowCount,
        outbox:outbox.rows};
    };
    for(const order of ['wave-first','deletion-first']){
      console.log(JSON.stringify({gate:'MIG-A05.4-B2-concurrency',order,phase:'start'}));
      const subject=await fixture(order==='wave-first'?'QA Rollback Fault':'QA Deletion Fixture');
      const peer=await fixture('QA Peer');
      const third=await fixture('QA Third');
      const {rows:[dm]}=await admin.query(
        "INSERT INTO public.conversations(participant_ids,status,kind) VALUES(ARRAY[$1,$2]::uuid[],'accepted','dm') RETURNING id",
        [subject.id,peer.id]);
      const writer=new Client({connectionString:writerUrl.href,ssl,connectionTimeoutMillis:5000,statement_timeout:15000});
      const blocker=new Client({connectionString:writerUrl.href,ssl,connectionTimeoutMillis:5000,statement_timeout:15000});
      const db=new DataSource({type:'postgres',url:workerUrl.href,ssl,entities:[],synchronize:false,
        extra:{max:1,connectionTimeoutMillis:5000,statement_timeout:15000,query_timeout:20000}});
      const pending=[];
      const invokeTracked=promise=>{pending.push(promise);void promise.catch(()=>undefined);return promise;};
      const identity=async client=>(await client.query(
        "SELECT pg_backend_pid() AS pid,current_database() AS db,session_user::text AS login,current_user::text AS effective,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls")).rows[0];
      const waitBlocked=async (pid,by)=>{
        for(let i=0;i<200;i++){
          const {rows:[r]}=await admin.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) AS blocked',[pid,by]);
          if(r.blocked)return;
          await sleep(20);
        }
        throw new Error('Expected blocking relationship not observed: '+order);
      };
      let writerConnected=false,blockerConnected=false;
      try {
        await writer.connect();writerConnected=true;
        await blocker.connect();blockerConnected=true;
        await db.initialize();
        const a=await identity(writer),b=await identity(blocker);
        for(const x of [a,b])assert.deepEqual({db:x.db,login:x.login,effective:x.effective,tls:x.tls},
          {db:'nexa_qa_bootstrap',login:role,effective:role,tls:true});
        const [w]=await db.query("SELECT pg_backend_pid() AS pid");
        assert.equal(new Set([a.pid,b.pid,w.pid]).size,3);
        const verify=async runner=>{
          const [x]=await runner.query("SELECT pg_backend_pid() AS pid,current_database() AS db,session_user::text AS login,current_user::text AS effective,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls");
          assert.deepEqual(x,{pid:w.pid,db:'nexa_qa_bootstrap',login:'nexus_staging_deletion_worker',
            effective:'nexus_staging_deletion_worker',tls:true});
        };
        const invoke=()=>executeDeletionCapability(db,subject.id,{password_hash:null,auth_version:subject.auth_version},verify);
        const insert=(from,to)=>writer.query('INSERT INTO public.waves(from_user_id,to_user_id,conversation_id) VALUES($1,$2,$3)',[from,to,dm.id]);
        if(order==='wave-first'){
          await writer.query('BEGIN');
          await insert(peer.id,third.id);
          const deletion=invokeTracked(invoke());
          await waitBlocked(w.pid,a.pid);
          await writer.query('COMMIT');
          await assert.rejects(deletion,e=>e.getResponse?.().code==='account.deletion_uncertain');
          assert.deepEqual(await state(subject.id,dm.id),{users:1,conversations:1,waves:1,outbox:[]});
          await admin.query("UPDATE public.users SET display_name='QA Retry' WHERE id=$1",[subject.id]);
          await invoke();
        }else{
          const {rows:[wave]}=await admin.query('INSERT INTO public.waves(from_user_id,to_user_id,conversation_id) VALUES($1,$2,$3) RETURNING id',[peer.id,third.id,dm.id]);
          await blocker.query('BEGIN');
          await blocker.query('UPDATE public.waves SET conversation_id=conversation_id WHERE id=$1',[wave.id]);
          const deletion=invokeTracked(invoke());
          await waitBlocked(w.pid,b.pid);
          const late=invokeTracked(insert(third.id,peer.id));
          await waitBlocked(a.pid,w.pid);
          await blocker.query('COMMIT');
          await deletion;
          await assert.rejects(late,{code:'23503'});
        }
        assert.deepEqual(await state(subject.id,dm.id),{users:0,conversations:0,waves:0,
          outbox:[{user_id:subject.id,status:'queued'}]});
        await assert.rejects(invoke(),e=>e.getResponse?.().code==='account.not_found');
        await assert.rejects(db.query('DELETE FROM public.users WHERE false'),{code:'42501'});
        console.log(JSON.stringify({gate:'MIG-A05.4-B2-concurrency',order,verifiedTls:true,
          independentSessions:true,observedBlocking:true,orphanDenied:true,
          rollbackRetryVerified:order==='wave-first',lateForeignKeyDenied:order==='deletion-first',
          durableOutbox:true,repeatDenied:true,directDmlDenied:true}));
      } finally {
        await Promise.allSettled([writerConnected&&writer.query('ROLLBACK'),blockerConnected&&blocker.query('ROLLBACK')]);
        await Promise.allSettled(pending);
        await Promise.allSettled([writer.end(),blocker.end()]);
        if(db.isInitialized)await db.destroy();
      }
    }
  } finally {
    await admin.query('DROP TRIGGER IF EXISTS qa_mig_a05_reject_delete ON public.users; DROP FUNCTION IF EXISTS public.qa_mig_a05_reject_delete();');
    await admin.query('DROP OWNED BY '+role+'; DROP ROLE '+role);
  }
}
module.exports={verifyConcurrency};
