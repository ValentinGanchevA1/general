import { validatePrivilegedTarget } from './privileged-db-connections';

describe('privileged database target validation',()=>{
  const runtime='postgresql://nexus_staging_runtime:runtime-password@127.0.0.1:5432/nexa_qa_bootstrap';
  const analytics='postgresql://nexus_staging_analytics_privacy:worker-password@127.0.0.1:5432/nexa_qa_bootstrap';
  const role='nexus_staging_analytics_privacy';
  it('accepts a distinct same-target identity',()=>{
    expect(validatePrivilegedTarget(runtime,analytics,role)).toEqual({role,database:'nexa_qa_bootstrap'});
  });
  it.each([runtime,analytics.replace('worker-password','runtime-password'),analytics.replace('127.0.0.1','example.invalid'),
    analytics.replace('5432','6543'),analytics.replace('nexa_qa_bootstrap','postgres'),analytics+'?options=unsafe',
    analytics+'#secret',analytics+'?sslmode=require&sslmode=disable',analytics.replace('nexus_staging_analytics_privacy','postgres')])('rejects invalid target %s',bad=>{
    expect(()=>validatePrivilegedTarget(runtime,bad,role)).toThrow('This operation is temporarily unavailable.');
  });
  it('rejects credential reuse with another privileged pool',()=>{
    expect(()=>validatePrivilegedTarget(runtime,analytics,role,[analytics.replace(role,'nexus_staging_moderation')])).toThrow();
  });
  it('binds pooled usernames to the same Supabase project suffix',()=>{
    const suffix='abcdefghijklmnopqrst';
    const r='postgresql://nexus_staging_runtime.'+suffix+':runtime-password@aws-0-eu-west-1.pooler.supabase.com:5432/postgres';
    const w='postgresql://'+role+'.'+suffix+':worker-password@aws-0-eu-west-1.pooler.supabase.com:5432/postgres';
    expect(validatePrivilegedTarget(r,w,role)).toEqual({role,database:'postgres'});
    expect(()=>validatePrivilegedTarget(r,w.replace(suffix,'zyxwvutsrqponmlkjihg'),role)).toThrow();
  });
});
