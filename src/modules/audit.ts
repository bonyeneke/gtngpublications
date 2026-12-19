import { Router } from 'express';
import { z } from 'zod';
import { db } from '../core.js';
import { permit } from './roles.js';

export const auditLogs = Router();
auditLogs.get('/', permit('reports'), async (req, res) => {
  const before = z.iso.datetime().optional().parse(req.query.before);
  res.json(await db.auditLog.findMany({
    where: before ? { createdAt: { lt: new Date(before) } } : undefined,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200,
  }));
});
