import 'reflect-metadata';
import { ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { DataSource } from 'typeorm';

import { AdultEligibilityService } from '../modules/auth/adult-eligibility.service';
import { WsJwtGuard } from './ws-jwt.guard';

describe('WsJwtGuard — adult eligibility on every event', () => {
  let verify: jest.Mock;
  let eligibility: jest.Mock;
  let query: jest.Mock;
  let disconnect: jest.Mock;
  let data: { userId?: string };
  let guard: WsJwtGuard;

  function context(token?: string): ExecutionContext {
    return {
      switchToWs: () => ({
        getClient: () => ({
          handshake: { auth: { token } },
          data,
          disconnect,
        }),
      }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    verify = jest.fn().mockReturnValue({ sub: '11111111-1111-4111-8111-111111111111', email: 'test@example.test' });
    eligibility = jest.fn().mockResolvedValue(undefined);
    query = jest.fn().mockResolvedValue([{ id: '11111111-1111-4111-8111-111111111111' }]);
    disconnect = jest.fn();
    data = {};
    guard = new WsJwtGuard(
      { verify } as unknown as JwtService,
      { assertEligible: eligibility } as unknown as AdultEligibilityService,
      { query } as unknown as DataSource,
    );
  });

  it('rejects missing bearer token without a database read', async () => {
    await expect(guard.canActivate(context())).resolves.toBe(false);
    expect(disconnect).toHaveBeenCalledWith(true);
    expect(eligibility).not.toHaveBeenCalled();
  });

  it('revalidates eligible DOB every time, even for an existing socket', async () => {
    await expect(guard.canActivate(context('valid-token'))).resolves.toBe(true);
    await expect(guard.canActivate(context('valid-token'))).resolves.toBe(true);
    expect(eligibility).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledTimes(2);
    expect(eligibility).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
    expect(data.userId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('disconnects an already authorized socket when DOB is revoked', async () => {
    await expect(guard.canActivate(context('token'))).resolves.toBe(true);
    eligibility.mockRejectedValueOnce(new Error('age missing'));
    await expect(guard.canActivate(context('token'))).resolves.toBe(false);
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('denies a stale credential epoch on the next inbound event', async () => {
    await expect(guard.canActivate(context('token'))).resolves.toBe(true);
    query.mockResolvedValueOnce([]);
    await expect(guard.canActivate(context('token'))).resolves.toBe(false);
    expect(disconnect).toHaveBeenCalledWith(true);
    expect(eligibility).toHaveBeenCalledTimes(1);
  });

  it('denies a credential lookup outage before eligibility', async () => {
    query.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(guard.canActivate(context('token'))).resolves.toBe(false);
    expect(disconnect).toHaveBeenCalledWith(true);
    expect(eligibility).not.toHaveBeenCalled();
  });

  it('rejects a changed subject on an existing socket', async () => {
    data.userId = '22222222-2222-4222-8222-222222222222';
    await expect(guard.canActivate(context('token'))).resolves.toBe(false);
    expect(query).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('fails closed on unavailable eligibility database', async () => {
    eligibility.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(guard.canActivate(context('token'))).resolves.toBe(false);
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('rejects malformed payloads and expired tokens before the DB lookup', async () => {
    verify.mockReturnValueOnce({ email: 'test@example.test' })
      .mockImplementationOnce(() => { throw new Error('jwt expired'); });
    await expect(guard.canActivate(context('bad-payload'))).resolves.toBe(false);
    await expect(guard.canActivate(context('expired-token'))).resolves.toBe(false);
    expect(disconnect).toHaveBeenCalledTimes(2);
    expect(eligibility).not.toHaveBeenCalled();
  });
});
