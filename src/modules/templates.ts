import { Router } from 'express';
import { z } from 'zod';
import { audit, content, db, id, label, subject } from '../core.js';
import { permit } from './roles.js';

const templateInput = z.object({ name: label, subject, body: content });
export const templates = Router();
templates.use(permit('edit'));
templates.get('/', async (_req, res) => res.json(await db.template.findMany({ orderBy: { name: 'asc' } })));
templates.post('/', async (req, res) => {
  const data = templateInput.parse(req.body);
  res.status(201).json(await db.$transaction(async tx => {
    const template = await tx.template.create({ data });
    await audit(tx, res.locals.user.id, 'template.created', template.id);
    return template;
  }));
});
templates.put('/:id', async (req, res) => {
  const templateId = id.parse(req.params.id);
  const data = templateInput.parse(req.body);
  res.json(await db.$transaction(async tx => {
    const template = await tx.template.update({ where: { id: templateId }, data });
    await audit(tx, res.locals.user.id, 'template.updated', templateId);
    return template;
  }));
});
templates.delete('/:id', async (req, res) => {
  const templateId = id.parse(req.params.id);
  await db.$transaction(async tx => {
    await tx.template.delete({ where: { id: templateId } });
    await audit(tx, res.locals.user.id, 'template.deleted', templateId);
  });
  res.sendStatus(204);
});
