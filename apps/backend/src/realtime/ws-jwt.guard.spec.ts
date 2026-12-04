import 'reflect-metadata';
import { ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { DataSource } from 'typeorm';

import { AdultEligibilityService } from '../modules/auth/adult-eligibility.service';
import { WsJwtGuard } from './ws-jwt.guard';

describe('WsJwtGuard — session epoch and adult eligibility on every event', () => {
  const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  let verify: jest.Mock;
  let eligibility: jest.Mock;
  let query: jest.Mock;
  let disconnect: jest.Mock;
  let data: { userId?: string };
  let guard: WsJwtGuard;

  function context(token?: unknown): ExecutionContext {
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
    verify = jest.fn().mockReturnValue({ sub: userId, email: 'test@example.test', auth_version: 2 });
    query = jest.fn().mockResolvedValue([{ id: userId }]);
    eligibility = jest.fn().mockResolvedValue(undefined);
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
    expect(query).not.toHaveBeenCalled();
    expect(eligibility).not.toHaveBeenCalled();
  });

  it.each([123, {}, ['token'], true])('rejects non-string handshake token %p before verification', async token => {
    await expect(guard.canActivate(context(token))).resolves.toBe(false);
    expect(verify).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('rejects a changed subject on an existing socket before database access', async () => {
    data.userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await expect(guard.canActivate(context('token'))).resolves.toBe(false);
    expect(query).not.toHaveBeenCalled();
    expect(eligibility).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('revalidates eligible DOB every time, even for an existing socket', async () => {
    await expect(guard.canActivate(context('valid-token'))).resolves.toBe(true);
    await expect(guard.canActivate(context('valid-token'))).resolves.toBe(true);
    expect(eligibility).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('auth_version = $2'), [userId, 2]);
    expect(eligibility).toHaveBeenCalledWith(userId);
    expect(data.userId).toBe(userId);
  });

  it('disconnects an existing socket when its credential epoch is revoked', async () => {
    await expect(guard.canActivate(context('token'))).resolves.toBe(true);
    query.mockResolvedValueOnce([]);
    await expect(guard.canActivate(context('token'))).resolves.toBe(false);
    expect(disconnect).toHaveBeenCalledWith(true);
    expect(eligibility).toHaveBeenCalledTimes(1);
  });

  it('fails closed when session verification cannot reach PostgreSQL', async () => {
    query.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(guard.canActivate(context('token'))).resolves.toBe(false);
    expect(disconnect).toHaveBeenCalledWith(true);
    expect(eligibility).not.toHaveBeenCalled();
    expect(data.userId).toBeUndefined();
  });

  it('binds a legacy JWT without an epoch to epoch zero', async () => {
    verify.mockReturnValueOnce({ sub: userId });
    await expect(guard.canActivate(context('legacy-token'))).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('auth_version = $2'), [userId, 0]);
  });

  it('rejects a malformed epoch before querying PostgreSQL', async () => {
    verify.mockReturnValueOnce({ sub: userId, auth_version: '2' });
    await expect(guard.canActivate(context('bad-epoch'))).resolves.toBe(false);
    expect(query).not.toHaveBeenCalled();
    expect(eligibility).not.toHaveBeenCalled();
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
    expect(query).not.toHaveBeenCalled();
    expect(eligibility).not.toHaveBeenCalled();
  });
});
