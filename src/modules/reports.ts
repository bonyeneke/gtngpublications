import { Router } from 'express';
import { z } from 'zod';
import { audit, db, id, Problem } from '../core.js';
import { csv } from './contacts.js';
import { permit } from './roles.js';

export const reports = Router();
reports.use(permit('reports'));
reports.get('/', async (_req, res) => {
  const counts = await db.emailJob.groupBy({ by: ['status'], _count: { _all: true } });
  res.json(counts.map(row => ({ status: row.status, count: row._count._all })));
});
const reportSelect = {
  id: true, email: true, status: true, attempts: true, provider: true, mode: true, lastCode: true, updatedAt: true,
} as const;
reports.get('/publication/:id', async (req, res) => {
  res.json(await db.emailJob.findMany({
    where: { publicationId: id.parse(req.params.id) }, select: reportSelect, orderBy: { email: 'asc' },
  }));
});
reports.get('/publication/:id/export', async (req, res) => {
  const rows = await db.emailJob.findMany({
    where: { publicationId: id.parse(req.params.id) }, select: reportSelect, orderBy: { email: 'asc' },
  });
  res.attachment('delivery-report.csv').type('csv').send(csv([
    ['email', 'status', 'attempts', 'provider', 'mode', 'code', 'updatedAt'],
    ...rows.map(row => [row.email, row.status, row.attempts, row.provider, row.mode, row.lastCode, row.updatedAt.toISOString()]),
  ]));
});
reports.post('/jobs/:id/resolve', permit('admin'), async (req, res) => {
  const jobId = id.parse(req.params.id);
  const { status, reason } = z.object({ status: z.enum(['ACCEPTED', 'FAILED']), reason: z.string().trim().min(8).max(160) }).parse(req.body);
  await db.$transaction(async tx => {
    const changed = await tx.emailJob.updateMany({
      where: { id: jobId, status: 'UNCERTAIN' },
      data: { status, owner: null, leaseUntil: null, lastCode: 'OPERATOR_CONFIRMED' },
    });
    if (!changed.count) throw new Problem(409, 'Only uncertain submissions may be reconciled');
    await audit(tx, res.locals.user.id, 'email.reconciled', jobId, { status, reason });
  });
  res.sendStatus(204);
});
