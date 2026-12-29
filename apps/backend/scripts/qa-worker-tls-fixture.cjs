'use strict';
// Only the runner-local, CI-created PostgreSQL service can receive this ephemeral TLS setup.
// No production/staging URL, credentials, or persistent infrastructure are accepted.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdirSync,readFileSync,writeFileSync,rmSync,lstatSync,realpathSync}=require('node:fs');
const {randomUUID}=require('node:crypto');
const {join,isAbsolute}=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');

async function prepareWorkerTlsFixture(admin) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  assert.equal(admin.connectionParameters.host,'127.0.0.1');
  assert.equal(Number(admin.connectionParameters.port),5432);
  assert.deepEqual((await admin.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS role")).rows,
    [{db:'nexa_qa_bootstrap',login:'nexa_qa',role:'nexa_qa'}]);
  const id=process.env.NEXUS_QA_POSTGRES_CONTAINER;
  if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw new Error('Missing isolated PostgreSQL service identifier');
  // Do not execute binaries resolved through the repository or inherited PATH.
  const env={PATH:'/usr/bin:/bin',LANG:'C',HOME:process.env.HOME};
  const docker=(...args)=>execFileSync('/usr/bin/docker',['--host','unix:///var/run/docker.sock',...args],{env,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:15000});
  const [service]=JSON.parse(docker('inspect',id));
  assert.equal(service.Id,id);
  assert.equal(service.Config.Image,'postgis/postgis:17-3.7');
  assert.equal(service.State.Running,true);
  assert.deepEqual(service.NetworkSettings.Ports['5432/tcp'],[{HostIp:'127.0.0.1',HostPort:'5432'}]);
  assert.ok(service.Config.Env.includes('POSTGRES_USER=nexa_qa')&&service.Config.Env.includes('POSTGRES_DB=nexa_qa_bootstrap'));
  // Compare the actual server data-directory setting to the container's local socket.
  const inside=docker('exec',id,'psql','-X','-At','-U','nexa_qa','-d','nexa_qa_bootstrap','-c','SELECT system_identifier FROM pg_control_system()').trim();
  const actual=(await admin.query('SELECT system_identifier::text AS id FROM pg_control_system()')).rows[0].id;
  assert.ok(/^\d+$/.test(inside)&&inside===actual,'Disposable database identity mismatch');
  // Use only the runner-owned private workspace, never the shared OS temp directory.
  const runnerTemp=process.env.RUNNER_TEMP;
  if(!runnerTemp||!isAbsolute(runnerTemp)||realpathSync(runnerTemp)!==runnerTemp)throw new Error('Invalid runner temporary workspace');
  const workspace=lstatSync(runnerTemp);
  if(!workspace.isDirectory()||workspace.uid!==process.getuid()||(workspace.mode&0o022)!==0)throw new Error('Unsafe runner temporary workspace');
  // Atomic exclusive directory creation: permissions are private from the first
  // filesystem operation, with no chmod window and no reuse of existing paths.
  const root=join(runnerTemp,'nexus-rem02-tls-'+randomUUID());
  mkdirSync(root,{mode:0o700,recursive:false});
  const allocated=lstatSync(root);
  if(!allocated.isDirectory()||allocated.uid!==process.getuid()||(allocated.mode&0o077)!==0){
    rmSync(root,{recursive:true,force:true});
    throw new Error('Invalid private TLS workspace');
  }
  // The target directory resides within the identified PostgreSQL data directory,
  // owned by postgres and private, rather than a predictable shared /tmp path.
  const pgdata=(await admin.query('SHOW data_directory')).rows[0].data_directory;
  if(typeof pgdata!=='string'||!/^\/var\/lib\/postgresql\/data(?:\/[a-zA-Z0-9_-]+)*$/.test(pgdata)){
    rmSync(root,{recursive:true,force:true});
    throw new Error('Unexpected disposable data directory');
  }
  const dest=pgdata+'/nexus-rem02-tls-'+randomUUID();
  const openssl=(...args)=>execFileSync('/usr/bin/openssl',args,{cwd:root,env,stdio:['ignore','pipe','pipe'],timeout:15000});
  try {
    for(const name of ['ca','other']){
      openssl('req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Nexus ephemeral '+name,
        '-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign',
        '-keyout',name+'.key','-out',name+'.crt');
    }
    openssl('req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=127.0.0.1','-keyout','server.key','-out','server.csr');
    writeFileSync(join(root,'leaf.ext'),'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1\n',{mode:0o600,flag:'wx'});
    openssl('x509','-req','-in','server.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-days','1','-extfile','leaf.ext','-out','server.crt');
    openssl('verify','-CAfile','ca.crt','-verify_ip','127.0.0.1','server.crt');
    docker('exec','-u','postgres',id,'mkdir','-m','700','--',dest);
    for(const name of ['server.key','server.crt'])docker('cp',join(root,name),id+':'+dest+'/'+name);
    docker('exec','-u','0',id,'chown','postgres:postgres',dest+'/server.key',dest+'/server.crt');
    docker('exec','-u','0',id,'chmod','600',dest+'/server.key');
    docker('exec','-u','0',id,'chmod','644',dest+'/server.crt');
    // ALTER SYSTEM is restricted to this validated disposable service. Leave
    // existing plaintext fixture sessions intact; new TLS sessions are tested separately.
    await admin.query("ALTER SYSTEM SET ssl_cert_file = '"+dest+"/server.crt'");
    await admin.query("ALTER SYSTEM SET ssl_key_file = '"+dest+"/server.key'");
    await admin.query("ALTER SYSTEM SET ssl = on");
    await admin.query('SELECT pg_reload_conf()');
    let ready=false;
    for(let i=0;i<50;i++){
      if((await admin.query('SHOW ssl')).rows[0].ssl==='on'){ready=true;break;}
      await sleep(100);
    }
    assert.ok(ready,'Disposable TLS configuration failed to load');
    return {trusted:readFileSync(join(root,'ca.crt'),'utf8'),untrusted:readFileSync(join(root,'other.crt'),'utf8')};
  } finally { rmSync(root,{recursive:true,force:true}); }
}
module.exports={prepareWorkerTlsFixture};
