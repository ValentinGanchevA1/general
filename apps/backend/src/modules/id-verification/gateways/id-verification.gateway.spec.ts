import type { JwtService } from '@nestjs/jwt';
import type { Socket } from 'socket.io';
import type { DataSource } from 'typeorm';
import { IdVerificationGateway } from './id-verification.gateway';

const reviewer='11111111-1111-4111-8111-111111111111';
const moderator='22222222-2222-4222-8222-222222222222';
function createSocket(token?: string) {
  const join=jest.fn().mockResolvedValue(undefined),disconnect=jest.fn(),emit=jest.fn();
  const data:Record<string,unknown>={};
  const socket={handshake:{auth:token?{token}:{}},data,join,disconnect,emit} as unknown as Socket;
  return {socket,join,disconnect,emit,data};
}
describe('ID reviewer Socket.IO boundary',()=>{
  const keys=['ADMIN_USER_IDS','MODERATOR_USER_IDS','ID_REVIEWER_USER_IDS','JWT_SECRET'] as const;
  const original=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  let verify:jest.Mock,query:jest.Mock,gateway:IdVerificationGateway;
  const claims=(sub:string)=>({sub,auth_version:1,exp:Math.floor(Date.now()/1000)+3600});
  beforeEach(()=>{
    process.env.ADMIN_USER_IDS=moderator;process.env.MODERATOR_USER_IDS=moderator;process.env.ID_REVIEWER_USER_IDS=reviewer;process.env.JWT_SECRET='fixture';
    verify=jest.fn();query=jest.fn().mockResolvedValue([{id:reviewer}]);
    gateway=new IdVerificationGateway({verify} as unknown as JwtService,{query} as unknown as DataSource);
  });
  afterEach(()=>{for(const key of keys){const value=original[key];if(value===undefined)delete process.env[key];else process.env[key]=value;}});
  it('denies missing JWT, invalid JWT, moderator and stale epoch',async()=>{
    const missing=createSocket();await gateway.handleConnection(missing.socket);expect(missing.disconnect).toHaveBeenCalledWith(true);
    verify.mockImplementationOnce(()=>{throw Error('invalid');});
    const invalid=createSocket('bad');await gateway.handleConnection(invalid.socket);expect(invalid.disconnect).toHaveBeenCalledWith(true);
    verify.mockReturnValueOnce(claims(moderator));
    const wrong=createSocket('fixture');await gateway.handleConnection(wrong.socket);expect(wrong.join).not.toHaveBeenCalled();expect(wrong.disconnect).toHaveBeenCalledWith(true);
    verify.mockReturnValueOnce(claims(reviewer));query.mockResolvedValueOnce([]);
    const stale=createSocket('fixture');await gateway.handleConnection(stale.socket);expect(stale.join).not.toHaveBeenCalled();expect(stale.disconnect).toHaveBeenCalledWith(true);
  });
  it('admits only valid reviewer and rechecks scope, epoch and expiry on delivery',async()=>{
    verify.mockReturnValue(claims(reviewer));const active=createSocket('fixture');
    await gateway.handleConnection(active.socket);expect(active.join).toHaveBeenCalledWith('admins');
    expect(active.data.reviewerSession).toMatchObject({sub:reviewer,auth_version:1});expect(JSON.stringify(active.data)).not.toContain('fixture');
    const event={id:'v1',userId:'u1',status:'pending' as const};
    const fetchSockets=jest.fn().mockResolvedValue([active.socket]);gateway.server={in:jest.fn().mockReturnValue({fetchSockets})} as unknown as IdVerificationGateway['server'];
    await gateway.emitVerificationUpdate(event);expect(active.emit).toHaveBeenCalledWith('verification:updated',event);
    active.emit.mockClear();query.mockResolvedValueOnce([]);
    await gateway.emitVerificationUpdate(event);expect(active.emit).not.toHaveBeenCalled();expect(active.disconnect).toHaveBeenCalledWith(true);
    active.disconnect.mockClear();delete process.env.ID_REVIEWER_USER_IDS;
    await gateway.emitVerificationUpdate(event);expect(active.emit).not.toHaveBeenCalled();expect(active.disconnect).toHaveBeenCalledWith(true);
    process.env.ID_REVIEWER_USER_IDS=reviewer;active.disconnect.mockClear();
    active.data.reviewerSession={...claims(reviewer),exp:1};
    await gateway.emitVerificationUpdate(event);expect(active.emit).not.toHaveBeenCalled();expect(active.disconnect).toHaveBeenCalledWith(true);
  });
});
