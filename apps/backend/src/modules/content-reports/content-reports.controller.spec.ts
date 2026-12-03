import 'reflect-metadata';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard, ModeratorGuard, IdReviewerGuard } from '../id-verification/admin.guard';
import { AdminContentReportsController, ContentReportsController } from './content-reports.controller';

describe('content reports authentication boundaries', () => {
  const keys = ['ADMIN_USER_IDS', 'MODERATOR_USER_IDS', 'ID_REVIEWER_USER_IDS'] as const;
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  beforeEach(() => { for (const key of keys) delete process.env[key]; });
  afterEach(() => {
    for (const key of keys) {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('allows public report submission only after JWT authentication', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, ContentReportsController) as unknown[];
    expect(guards).toContain(JwtAuthGuard);
    expect(guards).not.toContain(AdminGuard);
    expect(guards).not.toContain(ModeratorGuard);
  });

  it('requires both JWT authentication and administrator permission for moderation', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminContentReportsController) as unknown[];
    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(ModeratorGuard);
    expect(guards).not.toContain(AdminGuard);
    expect(guards).not.toContain(IdReviewerGuard);
  });

  it('fails closed without MODERATOR_USER_IDS, including legacy admins and reviewers', () => {
    delete process.env.MODERATOR_USER_IDS;
    const actor = '11111111-1111-4111-8111-111111111111';
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user: { id: actor } }) }),
    } as unknown as ExecutionContext;
    const guard = new ModeratorGuard();
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    process.env.ADMIN_USER_IDS = actor;
    process.env.ID_REVIEWER_USER_IDS = actor;
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    process.env.MODERATOR_USER_IDS = '22222222-2222-4222-8222-222222222222';
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('permits a specifically allow-listed administrator', () => {
    const actor = '33333333-3333-4333-8333-333333333333';
    process.env.MODERATOR_USER_IDS = actor;
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user: { id: actor } }) }),
    } as unknown as ExecutionContext;
    expect(new ModeratorGuard().canActivate(context)).toBe(true);
  });
});
