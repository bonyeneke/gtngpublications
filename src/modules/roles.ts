import type { Role } from '@prisma/client';
import type { RequestHandler } from 'express';
import { Problem } from '../core.js';

export const permissions = {
  publications: ['ADMIN', 'EDITOR', 'APPROVER', 'DISTRIBUTOR', 'AUDITOR'],
  edit: ['ADMIN', 'EDITOR'],
  approve: ['ADMIN', 'APPROVER'],
  distribute: ['ADMIN', 'DISTRIBUTOR'],
  contacts: ['ADMIN', 'EDITOR', 'DISTRIBUTOR'],
  reports: ['ADMIN', 'DISTRIBUTOR', 'AUDITOR'],
  admin: ['ADMIN'],
} satisfies Record<string, Role[]>;

export function permit(permission: keyof typeof permissions): RequestHandler {
  return (_req, res, next) => {
    const user = res.locals.user;
    if (!user) throw new Problem(401, 'Sign in required');
    if (!(permissions[permission] as Role[]).includes(user.role)) throw new Problem(403, 'Permission denied');
    next();
  };
}
