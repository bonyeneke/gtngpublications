import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { audit, db, id, Problem } from '../core.js';
import { permit } from './roles.js';

const unsubscribeToken = z.string().regex(/^[a-f0-9]{64}$/);
export const publicSubscriptions = Router();
publicSubscriptions.use(rateLimit({ windowMs: 60000, limit: 60 }));
publicSubscriptions.get('/:token', (req, res) => {
  const token = unsubscribeToken.parse(req.params.token);
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).type('html').send(
    '<!doctype html><html lang="en"><title>Unsubscribe</title><main><h1>Unsubscribe from publications</h1>' +
    '<form method="post" action="/unsubscribe/' + token + '"><button>Confirm unsubscribe</button></form></main></html>',
  );
});
publicSubscriptions.post('/:token', async (req, res) => {
  const token = unsubscribeToken.parse(req.params.token);
  await db.$transaction(async tx => {
    const contact = await tx.contact.findUnique({ where: { unsubscribeToken: token } });
    if (!contact || contact.kind !== 'EXTERNAL') return;
    const changed = await tx.contact.updateMany({
      where: { id: contact.id, kind: 'EXTERNAL', unsubscribedAt: null },
      data: { unsubscribedAt: new Date(), consent: false },
    });
    if (changed.count) await audit(tx, null, 'subscription.unsubscribed', contact.id);
  });
  res.set('Cache-Control', 'no-store').type('text').send('Your unsubscribe request was processed.');
});
export const subscriptions = Router();
subscriptions.patch('/:id', permit('admin'), async (req, res) => {
  const contactId = id.parse(req.params.id);
  const { consent, reason } = z.object({ consent: z.boolean(), reason: z.string().trim().min(5).max(160) }).parse(req.body);
  await db.$transaction(async tx => {
    const changed = await tx.contact.updateMany({
      where: { id: contactId, kind: 'EXTERNAL' },
      data: { consent, unsubscribedAt: consent ? null : new Date() },
    });
    if (!changed.count) throw new Problem(404, 'External contact not found');
    await audit(tx, res.locals.user.id, consent ? 'subscription.resubscribed' : 'subscription.suppressed', contactId, { reason });
  });
  res.sendStatus(204);
});
