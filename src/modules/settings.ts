import { Router } from 'express';
import { z } from 'zod';
import { audit, config, db } from '../core.js';
import { providerNames } from './providers.js';
import { permit } from './roles.js';

export const settings = Router();
settings.use(permit('admin'));
settings.get('/', async (_req, res) => {
  const row = await db.setting.findUniqueOrThrow({ where: { id: 1 } });
  res.json({ ...row, mode: config.MAIL_MODE });
});
settings.patch('/', async (req, res) => {
  const limit = z.number().int().min(1).max(100000);
  const data = z.object({
    provider: z.enum(providerNames), perMinute: limit, perHour: limit, perDay: limit,
    perInterval: limit, intervalMinutes: z.number().int().min(1).max(60),
    maxAttempts: z.number().int().min(1).max(10), paused: z.boolean(),
  }).partial().parse(req.body);
  res.json(await db.$transaction(async tx => {
    const row = await tx.setting.update({ where: { id: 1 }, data });
    await audit(tx, res.locals.user.id, 'settings.updated', '1', data);
    return row;
  }));
});
