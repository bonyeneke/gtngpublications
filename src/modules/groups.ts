import { Router } from 'express';
import { z } from 'zod';
import { audit, db, id, label } from '../core.js';
import { permit } from './roles.js';

const groupInput = z.object({ name: label, contactIds: z.array(id).max(10000) });
export const groups = Router();
groups.use(permit('contacts'));
groups.get('/', async (_req, res) => res.json(await db.distributionGroup.findMany({ include: { members: true }, orderBy: { name: 'asc' } })));
groups.post('/', async (req, res) => {
  const { name, contactIds } = groupInput.parse(req.body);
  res.status(201).json(await db.$transaction(async tx => {
    const group = await tx.distributionGroup.create({
      data: { name, members: { create: [...new Set(contactIds)].map(contactId => ({ contactId })) } },
    });
    await audit(tx, res.locals.user.id, 'group.created', group.id);
    return group;
  }));
});
groups.put('/:id', async (req, res) => {
  const groupId = id.parse(req.params.id);
  const { name, contactIds } = groupInput.parse(req.body);
  res.json(await db.$transaction(async tx => {
    const group = await tx.distributionGroup.update({ where: { id: groupId }, data: { name } });
    await tx.membership.deleteMany({ where: { groupId } });
    await tx.membership.createMany({ data: [...new Set(contactIds)].map(contactId => ({ contactId, groupId })) });
    await audit(tx, res.locals.user.id, 'group.updated', groupId);
    return group;
  }));
});
groups.delete('/:id', async (req, res) => {
  const groupId = id.parse(req.params.id);
  await db.$transaction(async tx => {
    await tx.distributionGroup.delete({ where: { id: groupId } });
    await audit(tx, res.locals.user.id, 'group.deleted', groupId);
  });
  res.sendStatus(204);
});
