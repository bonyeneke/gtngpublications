import { extname } from 'node:path';
import { Audience, type Publication, type Prisma } from '@prisma/client';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { audit, config, content, db, id, label, log, Problem, subject } from '../core.js';
import { decisionInput, reviewChanges } from './approval.js';
import { eligible } from './contacts.js';
import { permit } from './roles.js';
import { assetBytes, persistAsset, removeAsset } from './storage.js';

const publicationInput = z.object({ title: label, category: label.default('General'), subject, body: content, audience: z.enum(Audience).default('INTERNAL_ONLY') });
const assetSelect = { id: true, filename: true, mediaType: true, placement: true } as const;
const upload = multer({ limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 1 } });
export const publications = Router();
publications.use(permit('publications'));

export async function lockedPublication(tx: Prisma.TransactionClient, publicationId: string) {
  await tx.$queryRaw`SELECT id FROM Publication WHERE id = ${publicationId} FOR UPDATE`;
  const row = await tx.publication.findUnique({ where: { id: publicationId } });
  if (!row) throw new Problem(404, 'Publication not found');
  return row;
}
function editable(publication: Publication, user: { id: string; role: string }) {
  if (publication.authorId !== user.id) throw new Problem(403, 'Only the author can edit this publication');
  if (!['DRAFT', 'REJECTED'].includes(publication.status)) throw new Problem(409, 'Publication content is locked');
}
publications.get('/', async (_req, res) => {
  res.json(await db.publication.findMany({ orderBy: { createdAt: 'desc' }, select: {
    id: true, title: true, category: true, audience: true, status: true, scheduledAt: true, paused: true, cancelled: true, createdAt: true,
  } }));
});
publications.get('/:id', async (req, res) => {
  const row = await db.publication.findUniqueOrThrow({
    where: { id: id.parse(req.params.id) }, include: { assets: { select: assetSelect } },
  });
  res.json(row);
});
publications.post('/', permit('edit'), async (req, res) => {
  const data = publicationInput.parse(req.body);
  res.status(201).json(await db.$transaction(async tx => {
    const row = await tx.publication.create({ data: { ...data, authorId: res.locals.user.id } });
    await audit(tx, res.locals.user.id, 'publication.created', row.id);
    return row;
  }));
});
publications.patch('/:id', permit('edit'), async (req, res) => {
  const publicationId = id.parse(req.params.id);
  const { revision, ...data } = publicationInput.partial().extend({ revision: z.number().int().nonnegative() }).parse(req.body);
  res.json(await db.$transaction(async tx => {
    const row = await lockedPublication(tx, publicationId);
    editable(row, res.locals.user);
    if (row.revision !== revision) throw new Problem(409, 'Reload the publication before editing');
    const updated = await tx.publication.update({ where: { id: row.id }, data: { ...data, revision: { increment: 1 }, status: 'DRAFT', reviewedBy: null, reviewNote: null } });
    await audit(tx, res.locals.user.id, 'publication.updated', row.id);
    return updated;
  }));
});
publications.post('/:id/submit', permit('edit'), async (req, res) => {
  const publicationId = id.parse(req.params.id);
  await db.$transaction(async tx => {
    const row = await lockedPublication(tx, publicationId);
    editable(row, res.locals.user);
    await tx.publication.update({ where: { id: row.id }, data: { status: 'REVIEW', revision: { increment: 1 }, reviewedBy: null, reviewNote: null } });
    await audit(tx, res.locals.user.id, 'publication.submitted', row.id);
  });
  res.sendStatus(204);
});
publications.post('/:id/review', permit('approve'), async (req, res) => {
  const publicationId = id.parse(req.params.id);
  const decision = decisionInput.parse(req.body);
  await db.$transaction(async tx => {
    const row = await lockedPublication(tx, publicationId);
    await tx.publication.update({ where: { id: row.id }, data: reviewChanges(row, res.locals.user.id, decision) });
    await audit(tx, res.locals.user.id, 'publication.' + decision.decision.toLowerCase(), row.id, { note: decision.note ?? '' });
  });
  res.sendStatus(204);
});
const distributionInput = z.object({
  all: z.boolean().default(false),
  groupIds: z.array(id).max(1000).default([]),
  contactIds: z.array(id).max(10000).default([]),
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
});
publications.post('/:id/distribute', permit('distribute'), async (req, res) => {
  const publicationId = id.parse(req.params.id);
  const data = distributionInput.parse(req.body);
  const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : new Date();
  res.status(201).json(await db.$transaction(async tx => {
    const row = await lockedPublication(tx, publicationId);
    if (row.status !== 'APPROVED') throw new Problem(409, 'Distribution requires approval and can only be created once');
    const settings = await tx.setting.findUniqueOrThrow({ where: { id: 1 } });
    const contacts = await tx.contact.findMany({ where: data.all ? {} : { OR: [
      { id: { in: data.contactIds } }, { groups: { some: { groupId: { in: data.groupIds } } } },
    ] }, take: 10001 });
    if (contacts.length > 10000) throw new Problem(400, 'Select up to 10,000 contacts per distribution');
    const recipients = new Map(contacts.filter(contact => eligible(row.audience, contact)).map(contact => [contact.email, contact]));
    if (!recipients.size) throw new Problem(400, 'No eligible recipients selected');
    await tx.publication.update({ where: { id: row.id }, data: { status: 'SCHEDULED', scheduledAt } });
    const jobs = [...recipients.values()].map(contact => ({
      contactId: contact.id, email: contact.email, publicationId: row.id, availableAt: scheduledAt,
      mode: config.MAIL_MODE, provider: config.MAIL_MODE === 'simulate' ? 'simulate' : settings.provider,
    }));
    for (let offset = 0; offset < jobs.length; offset += 500) {
      await tx.emailJob.createMany({ data: jobs.slice(offset, offset + 500) });
    }
    const summary = { queued: jobs.length, excluded: contacts.length - jobs.length };
    await audit(tx, res.locals.user.id, 'distribution.created', row.id, summary);
    return summary;
  }, { timeout: 30000 }));
});
publications.post('/:id/control', permit('distribute'), async (req, res) => {
  const publicationId = id.parse(req.params.id);
  const { action } = z.object({ action: z.enum(['pause', 'resume', 'cancel']) }).parse(req.body);
  await db.$transaction(async tx => {
    const row = await lockedPublication(tx, publicationId);
    if (row.status !== 'SCHEDULED' || row.cancelled) throw new Problem(409, 'Distribution is unavailable');
    await tx.publication.update({ where: { id: row.id }, data: { paused: action === 'pause', cancelled: action === 'cancel' } });
    if (action === 'cancel') {
      await tx.emailJob.updateMany({
        where: { publicationId: row.id, status: { in: ['PENDING', 'CLAIMED'] } },
        data: { status: 'SKIPPED', owner: null, leaseUntil: null, lastCode: 'CANCELLED' },
      });
    }
    await audit(tx, res.locals.user.id, 'distribution.' + action, row.id);
  });
  res.sendStatus(204);
});
publications.post('/:id/assets', permit('edit'), upload.single('file'), async (req, res) => {
  const publicationId = id.parse(req.params.id);
  if (!req.file) throw new Problem(400, 'Choose a file');
  const placement = z.enum(['ATTACHMENT', 'INLINE', 'BOTH']).default('ATTACHMENT').parse(req.body?.placement);
  const extension = extname(req.file.originalname).toLowerCase();
  const header = req.file.buffer.subarray(0, 8).toString('hex');
  const mediaType = extension === '.pdf' && header.startsWith('255044462d') ? 'application/pdf'
    : extension === '.png' && header === '89504e470d0a1a0a' ? 'image/png'
    : ['.jpg', '.jpeg'].includes(extension) && header.startsWith('ffd8ff') ? 'image/jpeg' : null;
  if (!mediaType) throw new Problem(400, 'Upload a PDF, PNG or JPEG file');
  if (mediaType === 'application/pdf' && placement !== 'ATTACHMENT') throw new Problem(400, 'PDFs can only be attachments');
  const filename = req.file.originalname.replace(/[^a-zA-Z0-9_. -]/g, '_').slice(-120);
  const storage = await persistAsset(req.file.buffer);
  try {
    const asset = await db.$transaction(async tx => {
      const row = await lockedPublication(tx, publicationId);
      editable(row, res.locals.user);
      if (await tx.asset.count({ where: { publicationId } }) >= 3) throw new Problem(400, 'A publication can have up to three files');
      const uploaded = await tx.asset.create({ data: { ...storage, publicationId, filename, mediaType, placement }, select: assetSelect });
      await tx.publication.update({ where: { id: row.id }, data: { revision: { increment: 1 } } });
      await audit(tx, res.locals.user.id, 'attachment.created', uploaded.id);
      return uploaded;
    });
    res.status(201).json(asset);
  } catch (error) {
    if (error instanceof Problem) await removeAsset(storage.storageKey).catch(() => log.warn('Attachment cleanup failed'));
    throw error;
  }
});
publications.delete('/:id/assets/:assetId', permit('edit'), async (req, res) => {
  const publicationId = id.parse(req.params.id);
  const assetId = id.parse(req.params.assetId);
  const asset = await db.$transaction(async tx => {
    const row = await lockedPublication(tx, publicationId);
    editable(row, res.locals.user);
    const removed = await tx.asset.delete({ where: { id: assetId, publicationId } });
    await tx.publication.update({ where: { id: row.id }, data: { revision: { increment: 1 } } });
    await audit(tx, res.locals.user.id, 'attachment.removed', assetId);
    return removed;
  });
  await removeAsset(asset.storageKey).catch(() => log.warn('Attachment cleanup failed'));
  res.sendStatus(204);
});
publications.get('/:id/assets/:assetId', async (req, res) => {
  const asset = await db.asset.findUniqueOrThrow({ where: { id: id.parse(req.params.assetId), publicationId: id.parse(req.params.id) } });
  if (asset.mediaType === 'image/png' || asset.mediaType === 'image/jpeg') res.type(asset.mediaType);
  else res.attachment(asset.filename).type('application/octet-stream');
  res.send(await assetBytes(asset));
});
