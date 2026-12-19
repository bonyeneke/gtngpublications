import { Router } from 'express';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { audit, db, email, id, label, Problem } from '../core.js';
import { hashPassword, password } from './authentication.js';
import { permit } from './roles.js';

const select = { id: true, email: true, name: true, role: true, active: true } as const;
export const users = Router();
users.use(permit('admin'));
users.get('/', async (_req, res) => res.json(await db.user.findMany({ select, orderBy: { name: 'asc' } })));
users.post('/', async (req, res) => {
  const { password: secret, ...data } = z.object({ email, name: label, role: z.enum(Role), password }).parse(req.body);
  const passwordHash = await hashPassword(secret);
  res.status(201).json(await db.$transaction(async tx => {
    const user = await tx.user.create({ data: { ...data, passwordHash }, select });
    await audit(tx, res.locals.user.id, 'user.created', user.id);
    return user;
  }));
});
users.patch('/:id', async (req, res) => {
  const userId = id.parse(req.params.id);
  const { password: secret, ...changes } = z.object({ name: label, role: z.enum(Role), active: z.boolean(), password }).partial().parse(req.body);
  if (userId === res.locals.user.id && (changes.active === false || (changes.role && changes.role !== 'ADMIN'))) {
    throw new Problem(409, 'You cannot deactivate or demote your own administrator account');
  }
  const passwordHash = secret ? await hashPassword(secret) : undefined;
  res.json(await db.$transaction(async tx => {
    const user = await tx.user.update({ where: { id: userId }, data: { ...changes, passwordHash }, select });
    await tx.session.deleteMany({ where: { userId } });
    await audit(tx, res.locals.user.id, 'user.updated', userId);
    return user;
  }));
});
