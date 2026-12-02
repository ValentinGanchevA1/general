import type { DataSource } from 'typeorm';
import { SecurityDataSources, securityDb, validateSecurityTarget } from './security-data-sources';

describe('scoped security database boundaries', () => {
  const runtime='postgresql://nexus_staging_runtime:fixture-one@127.0.0.1:5432/nexa_qa_bootstrap';
  const moderator='postgresql://nexus_staging_moderator:fixture-two@127.0.0.1:5432/nexa_qa_bootstrap';
  const original=process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB;
  const originalUrl=process.env.MODERATION_DATABASE_URL;
  afterEach(()=>{
    if(original===undefined)delete process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB;
    else process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB=original;
    if(originalUrl===undefined)delete process.env.MODERATION_DATABASE_URL;
    else process.env.MODERATION_DATABASE_URL=originalUrl;
  });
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
});
