import { Kind, type Contact } from '@prisma/client';
import { Router } from 'express';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { audit, config, db, email, id, label, Problem, token } from '../core.js';
import { permit } from './roles.js';

const fields = z.object({ email, name: label, organisation: z.string().trim().max(160).default(''), active: z.boolean().default(true), consent: z.boolean().default(false) });
const select = { id: true, email: true, name: true, organisation: true, active: true, kind: true, consent: true, unsubscribedAt: true } as const;
const internalDomains = new Set(config.INTERNAL_DOMAINS.split(',').map(domain => domain.trim().toLowerCase()).filter(Boolean));
export const internalAddress = (address: string) => internalDomains.has(address.split('@').at(-1)!.toLowerCase());

export function eligible(audience: string, contact: Pick<Contact, 'kind' | 'email' | 'active' | 'consent' | 'unsubscribedAt'>) {
  if (!contact.active || contact.unsubscribedAt) return false;
  if (contact.kind === 'INTERNAL') return internalAddress(contact.email);
  return audience === 'INTERNAL_AND_EXTERNAL' && contact.consent;
}
export const csv = (rows: unknown[][]) => rows.map(row => row.map(value => {
  let cell = value == null ? '' : String(value);
  if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"', '""') + '"';
}).join(',')).join('\r\n');

export function contactRouter(kind: Kind) {
  const router = Router();
  router.use(permit('contacts'));
  function validateDomain(address: string) {
    if (kind === 'INTERNAL' && !internalAddress(address)) throw new Problem(400, 'Internal contacts require a configured internal domain');
  }
  router.get('/', async (_req, res) => res.json(await db.contact.findMany({ where: { kind }, select, orderBy: { name: 'asc' } })));
  router.get('/export', async (_req, res) => {
    const contacts = await db.contact.findMany({ where: { kind } });
    res.attachment('contacts.csv').type('csv').send(csv([
      ['email', 'name', 'organisation', 'active', 'consent', 'unsubscribedAt'],
      ...contacts.map(c => [c.email, c.name, c.organisation, c.active, c.consent, c.unsubscribedAt?.toISOString()]),
    ]));
  });
  router.post('/', async (req, res) => {
    const data = fields.parse(req.body);
    validateDomain(data.email);
    res.status(201).json(await db.$transaction(async tx => {
      const row = await tx.contact.create({ data: { ...data, kind, unsubscribeToken: token() }, select });
      await audit(tx, res.locals.user.id, 'contact.created', row.id);
      return row;
    }));
  });
  router.patch('/:id', async (req, res) => {
    const contactId = id.parse(req.params.id);
    const data = fields.omit({ email: true, consent: true }).partial().parse(req.body);
    res.json(await db.$transaction(async tx => {
      const row = await tx.contact.update({ where: { id: contactId, kind }, data, select });
      await audit(tx, res.locals.user.id, 'contact.updated', row.id);
      return row;
    }));
  });
  router.post('/import', async (req, res) => {
    const { source } = z.object({ source: z.string().min(1).max(256000) }).parse(req.body);
    let rows: Record<string, string>[];
    try {
      rows = parse(source, {
        columns: (names: string[]) => {
          const columns = names.map(name => name.trim());
          if (!columns.includes('email') || !columns.includes('name') || new Set(columns).size !== columns.length) {
            throw new Error('Headers must include email and name once');
          }
          return columns;
        },
        bom: true, skip_empty_lines: true, trim: true,
      });
    } catch (error) {
      throw new Problem(400, error instanceof Error ? error.message : 'Invalid CSV');
    }
    if (rows.length > 1000) throw new Problem(400, 'Import up to 1,000 contacts per file');
    const contacts = new Map<string, z.infer<typeof fields>>();
    for (const [index, row] of rows.entries()) {
      const result = fields.safeParse({ email: row.email, name: row.name, organisation: row.organisation, consent: row.consent === 'true', active: row.active !== 'false' });
      if (!result.success) throw new Problem(400, 'Invalid contact on CSV row ' + (index + 2));
      validateDomain(result.data.email);
      if (!contacts.has(result.data.email)) contacts.set(result.data.email, result.data);
    }
    const added = await db.$transaction(async tx => {
      const result = await tx.contact.createMany({
        data: [...contacts.values()].map(data => ({ ...data, kind, unsubscribeToken: token() })), skipDuplicates: true,
      });
      await audit(tx, res.locals.user.id, 'contact.imported', kind, { added: result.count, skipped: rows.length - result.count });
      return result.count;
    });
    res.json({ added, skipped: rows.length - added });
  });
  return router;
}
