import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

export function getAdminUserIds(): string[] {
  return (process.env.ADMIN_USER_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

export function isAdminUserId(userId: string | undefined): boolean {
  return Boolean(userId && getAdminUserIds().includes(userId));
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      user?: { id?: string; sub?: string };
    }>();
    const userId = req.user?.id ?? req.user?.sub;

    if (!isAdminUserId(userId)) {
      throw new ForbiddenException('Admin access required');
    }
    return true;
  }
}

export type AdminScope = 'moderator' | 'reviewer';
const scopedEnv = { moderator: 'MODERATOR_USER_IDS', reviewer: 'ID_REVIEWER_USER_IDS' } as const;

export function getScopedAdminUserIds(scope: AdminScope): string[] {
  return [...new Set((process.env[scopedEnv[scope]] ?? '').split(',').map(id => id.trim()).filter(Boolean))];
}

/** No fallback to the legacy global administrator list on scoped endpoints. */
export function hasAdminScope(userId: string | undefined, scope: AdminScope): boolean {
  return Boolean(userId && getScopedAdminUserIds(scope).includes(userId));
}

function authorizeScope(context: ExecutionContext, scope: AdminScope): boolean {
  // JwtAuthGuard supplies the authenticated canonical id; never trust request body or claims.
  const req = context.switchToHttp().getRequest<{ user?: { id?: string } }>();
  if (!hasAdminScope(req.user?.id, scope)) throw new ForbiddenException('Scoped admin access required');
  return true;
}

@Injectable()
export class ModeratorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean { return authorizeScope(context, 'moderator'); }
}

@Injectable()
export class IdReviewerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean { return authorizeScope(context, 'reviewer'); }
}
