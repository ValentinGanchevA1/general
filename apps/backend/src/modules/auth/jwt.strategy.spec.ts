import 'reflect-metadata';
import { UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { JwtStrategy, type JwtPayload } from './jwt.strategy';

const subject = '11111111-1111-4111-8111-111111111111';
const payload = { sub: subject, email: 'fixture@example.invalid' };

describe('JwtStrategy access-token credential epoch', () => {
  const previous = process.env.JWT_SECRET;
  let query: jest.Mock;
  let strategy: JwtStrategy;

  beforeEach(() => {
    process.env.JWT_SECRET = 'disposable-jwt-strategy-unit-test-only';
    query = jest.fn().mockResolvedValue([{ id: subject }]);
    strategy = new JwtStrategy({ query } as unknown as DataSource);
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  });

  it('accepts a matching version only for an active account', async () => {
    await expect(strategy.validate({ ...payload, auth_version: 4 })).resolves.toEqual({
      id: subject, email: payload.email,
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('deleted_at IS NULL AND auth_version = $2'), [subject, 4],
    );
  });

  it('exposes only valid recent auth time, never iat', async () => {
    const now = Math.floor(Date.now()/1000);
    await expect(strategy.validate({...payload, auth_time:now})).resolves.toEqual({...{id:subject,email:payload.email},authenticatedAt:now});
    await expect(strategy.validate({...payload, auth_time:now-301})).resolves.toEqual({id:subject,email:payload.email});
    const issuedOnly = {...payload, iat:now};
    await expect(strategy.validate(issuedOnly)).resolves.toEqual({id:subject,email:payload.email});
  });

  it('maps unversioned legacy tokens to the initial epoch only', async () => {
    await expect(strategy.validate(payload)).resolves.toEqual({ id: subject, email: payload.email });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('auth_version = $2'), [subject, 0]);
  });

  it.each([undefined, 0, 3])('rejects a stale/deleted/missing account for version %s', async (version) => {
    query.mockResolvedValueOnce([]);
    await expect(strategy.validate({ ...payload, auth_version: version })).rejects.toMatchObject({
      response: { code: 'auth.session_changed' },
    });
  });

  it.each([null, '0', -1, 0.5, 2_147_483_648, Number.NaN])('rejects malformed version %s without SQL', async (version) => {
    await expect(strategy.validate({ ...payload, auth_version: version } as unknown as JwtPayload))
      .rejects.toBeInstanceOf(UnauthorizedException);
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects an invalid subject before querying PostgreSQL', async () => {
    await expect(strategy.validate({ ...payload, sub: 'not-a-uuid' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(query).not.toHaveBeenCalled();
  });

  it('fails closed with a redacted 503 on database failure', async () => {
    query.mockRejectedValueOnce(new Error('private database driver detail'));
    await expect(strategy.validate(payload)).rejects.toMatchObject({
      status: 503,
      response: {
        code: 'auth.session_check_unavailable',
        message: 'Session verification is temporarily unavailable.',
      },
    });
  });

  it.each([null, undefined, [], 42, 'invalid'])('rejects malformed payload %s before SQL', async (value) => {
    await expect(strategy.validate(value as unknown as JwtPayload)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(query).not.toHaveBeenCalled();
  });

  it('rechecks the version on each request instead of caching an earlier success', async () => {
    const versioned = { ...payload, auth_version: 4 };
    await expect(strategy.validate(versioned)).resolves.toEqual({ id: subject, email: payload.email });
    query.mockResolvedValueOnce([]);
    await expect(strategy.validate(versioned)).rejects.toMatchObject({
      response: { code: 'auth.session_changed' },
    });
    expect(query).toHaveBeenCalledTimes(2);
  });
});
