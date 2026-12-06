import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import type { DataSource } from 'typeorm';

import { UsersController } from '../users/users.controller';
import { UgcTermsAcceptanceGuard } from './ugc-terms-acceptance.guard';

describe('UGC Terms and profile privacy', () => {
  const env = process.env;
  const query = jest.fn();
  const guard = new UgcTermsAcceptanceGuard({ query } as unknown as DataSource, new Reflector());

  beforeEach(() => {
    query.mockReset().mockResolvedValue([]);
    process.env = {
      ...env,
      NEXUS_REQUIRE_UGC_TERMS: 'true',
      NEXUS_TERMS_VERSION: '1.0',
      NEXUS_TERMS_SHA256: 'a'.repeat(64),
    };
  });

  afterEach(() => { process.env = env; });

  function check(body: unknown, handler: 'updateProfile' | 'setCover' = 'updateProfile', authenticated = true) {
    const user = authenticated ? { id: 'test-user' } : undefined;
    return guard.canActivate(new ExecutionContextHost([{ body, user }], UsersController, UsersController.prototype[handler]));
  }

  it('lets an authenticated user reduce visibility before accepting updated Terms', async () => {
    await expect(check({ visibility: 'private', showAge: false })).resolves.toBe(true);
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    { visibility: 'private', bio: 'A new bio' },
    { showAge: true },
    { visibility: 'public' },
    { showAge: null },
    {},
  ])('requires acceptance for other profile updates %p', async body => {
    await expect(check(body)).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('limits the exception to the authenticated profile update handler', async () => {
    await expect(check({ visibility: 'private' }, 'updateProfile', false))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
    await expect(check({ visibility: 'private' }, 'setCover'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
