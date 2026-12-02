import type { DataSource } from 'typeorm';
import { SecurityDataSources, securityDb, validateSecurityTarget } from './security-data-sources';

describe('scoped security database boundaries', () => {
  const runtime='postgresql://nexus_staging_runtime:fixture-one@127.0.0.1:5432/nexa_qa_bootstrap';
  const moderator='postgresql://nexus_staging_moderator:fixture-two@127.0.0.1:5432/nexa_qa_bootstrap';
  const keys=['NEXUS_REQUIRE_SCOPED_SECURITY_DB','MODERATION_DATABASE_URL','ID_REVIEW_DATABASE_URL','VERIFICATION_DATABASE_URL','ACCOUNT_DELETION_DATABASE_URL','DATABASE_URL'] as const;
  const original=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  beforeEach(()=>{for(const key of keys)delete process.env[key];});
  afterEach(()=>{for(const key of keys){const value=original[key];if(value===undefined)delete process.env[key];else process.env[key]=value;}});
  it('accepts only the intended distinct same-target identity',()=>{
    expect(validateSecurityTarget(runtime,moderator,'moderator')).toBe('nexus_staging_moderator');
    for(const bad of [runtime,moderator.replace('fixture-two','fixture-one'),moderator.replace('127.0.0.1','example.invalid'),moderator.replace('nexa_qa_bootstrap','postgres'),moderator+'?options=unsafe']){
      expect(()=>validateSecurityTarget(runtime,bad,'moderator')).toThrow();
    }
    expect(()=>validateSecurityTarget(runtime,moderator,'reviewer')).toThrow();
  });
  it('rejects a missing required scope without opening a connection',async()=>{
    delete process.env.MODERATION_DATABASE_URL;
    process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB='true';
    const db={} as DataSource;
    await expect(securityDb(undefined,db,'moderator')).rejects.toMatchObject({status:503});
    await expect(new SecurityDataSources().get(db,'moderator')).rejects.toMatchObject({status:503});
  });
  it('retains existing behavior only when no scoped config is required or supplied',async()=>{
    delete process.env.MODERATION_DATABASE_URL;
    delete process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB;
    const db={} as DataSource;
    await expect(securityDb(undefined,db,'moderator')).resolves.toBe(db);
    await expect(new SecurityDataSources().get(db,'moderator')).resolves.toBe(db);
  });
  it('rejects partial, empty and malformed configuration even for another scope',async()=>{
    const db={} as DataSource;
    process.env.MODERATION_DATABASE_URL=moderator;
    await expect(new SecurityDataSources().get(db,'reviewer')).rejects.toMatchObject({status:503});
    await expect(securityDb(undefined,db,'reviewer')).rejects.toMatchObject({status:503});
    process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB='TRUE';
    await expect(new SecurityDataSources().get(db,'moderator')).rejects.toMatchObject({status:503});
    delete process.env.MODERATION_DATABASE_URL;
    process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB='false';
    process.env.VERIFICATION_DATABASE_URL='';
    await expect(new SecurityDataSources().get(db,'reviewer')).rejects.toMatchObject({status:503});
  });
  it('rejects reused scoped passwords before opening any pool',async()=>{
    process.env.DATABASE_URL=runtime;
    process.env.MODERATION_DATABASE_URL=moderator;
    process.env.ID_REVIEW_DATABASE_URL=moderator.replace('nexus_staging_moderator','nexus_staging_id_reviewer');
    process.env.VERIFICATION_DATABASE_URL=moderator.replace('nexus_staging_moderator','nexus_staging_verification_worker').replace('fixture-two','fixture-three');
    await expect(new SecurityDataSources().get({} as DataSource,'moderator')).rejects.toMatchObject({status:503});
  });
});
