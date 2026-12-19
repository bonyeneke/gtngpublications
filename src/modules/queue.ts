import type { EmailJob, Prisma, Setting } from '@prisma/client';
import { audit, config, db, log, token } from '../core.js';
import { eligible } from './contacts.js';
import { lockedPublication } from './publications.js';
import { getProvider, type Message, type Outcome } from './providers.js';
import { escapeHtml } from './email-format.js';
import { assetBytes } from './storage.js';

const claimLeaseMs = 120000;
const submissionLeaseMs = 600000;
export const retryDelay = (attempt: number) => Math.min(3600000, 30000 * 2 ** Math.max(0, attempt - 1));
export const recoveredStatus = (status: 'CLAIMED' | 'SUBMITTING') => status === 'CLAIMED' ? 'PENDING' : 'UNCERTAIN';

export async function recover(now = new Date()) {
  await db.$transaction(async tx => {
    await tx.emailJob.updateMany({
      where: { status: 'CLAIMED', leaseUntil: { lte: now } },
      data: { status: recoveredStatus('CLAIMED'), owner: null, leaseUntil: null, lastCode: 'CLAIM_EXPIRED' },
    });
    await tx.emailJob.updateMany({
      where: { status: 'SUBMITTING', leaseUntil: { lte: now } },
      data: { status: recoveredStatus('SUBMITTING'), lastCode: 'SUBMISSION_INTERRUPTED' },
    });
  });
}

export async function claim(now = new Date()) {
  return db.$transaction(async tx => {
    const jobs = await tx.$queryRaw<{ id: string }[]>`
      SELECT j.id FROM EmailJob j
      WHERE j.status = 'PENDING' AND j.availableAt <= ${now}
      AND (j.mode = 'simulate' OR ${config.MAIL_MODE} = 'live')
      AND EXISTS (SELECT 1 FROM Publication p WHERE p.id = j.publicationId AND p.paused = FALSE AND p.cancelled = FALSE)
      ORDER BY j.availableAt, j.id LIMIT 1 FOR UPDATE SKIP LOCKED
    `;
    if (!jobs.length) return;
    return tx.emailJob.update({
      where: { id: jobs[0].id },
      data: { status: 'CLAIMED', owner: token(), leaseUntil: new Date(now.getTime() + claimLeaseMs) },
    });
  }, { isolationLevel: 'ReadCommitted' });
}
const min = 60000;
export async function withinLimits(tx: Prisma.TransactionClient, settings: Setting, now: Date) {
  const limits = [[1, settings.perMinute], [settings.intervalMinutes, settings.perInterval], [60, settings.perHour], [1440, settings.perDay]];
  let next = now.getTime();
  for (const [minutes, allowed] of limits) {
    const where = { createdAt: { gt: new Date(now.getTime() - minutes * min) } };
    const count = await tx.sendPermit.count({ where });
    if (count >= allowed) {
      const blocking = await tx.sendPermit.findFirst({ where, orderBy: { createdAt: 'asc' }, skip: count - allowed });
      if (blocking) next = Math.max(next, blocking.createdAt.getTime() + minutes * min);
    }
  }
  return new Date(next);
}

async function prepare(claimed: EmailJob) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM Setting WHERE id = 1 FOR UPDATE`;
    const settings = await tx.setting.findUniqueOrThrow({ where: { id: 1 } });
    const publication = await lockedPublication(tx, claimed.publicationId);
    const now = new Date();
    await tx.$queryRaw`SELECT id FROM EmailJob WHERE id = ${claimed.id} FOR UPDATE`;
    const job = await tx.emailJob.findUniqueOrThrow({ where: { id: claimed.id } });
    if (job.status !== 'CLAIMED' || job.owner !== claimed.owner || !job.leaseUntil || job.leaseUntil <= now) return;

    const release = { owner: null, leaseUntil: null };
    await tx.$queryRaw`SELECT id FROM Contact WHERE id = ${job.contactId} FOR UPDATE`;
    const contact = await tx.contact.findUniqueOrThrow({ where: { id: job.contactId } });
    if (publication.cancelled || publication.status !== 'SCHEDULED' || !eligible(publication.audience, contact) || contact.email !== job.email) {
      await tx.emailJob.update({ where: { id: job.id }, data: { ...release, status: 'SKIPPED', lastCode: 'NO_LONGER_ELIGIBLE' } });
      return;
    }
    const availableAt = settings.paused ? new Date(now.getTime() + 15000) : await withinLimits(tx, settings, now);
    if (publication.paused || availableAt > now) {
      await tx.emailJob.update({ where: { id: job.id }, data: { ...release, status: 'PENDING', availableAt } });
      return;
    }
    await tx.sendPermit.create({ data: { createdAt: now } });
    await tx.emailJob.update({
      where: { id: job.id },
      data: { status: 'SUBMITTING', attempts: { increment: 1 }, leaseUntil: new Date(now.getTime() + submissionLeaseMs) },
    });
    const unsubscribe = contact.kind === 'EXTERNAL' ? new URL('/unsubscribe/' + contact.unsubscribeToken, config.APP_URL).href : undefined;
    return { publication, unsubscribe, attempt: job.attempts + 1, maxAttempts: settings.maxAttempts };
  }, { isolationLevel: 'ReadCommitted' });
}

export async function processOne() {
  const job = await claim();
  if (!job) return false;
  let attachments: Message['attachments'];
  let provider;
  try {
    provider = getProvider(job.mode, job.provider);
    if (!provider) throw new Error('Provider disabled');
    const assets = await db.asset.findMany({ where: { publicationId: job.publicationId } });
    attachments = (await Promise.all(assets.map(async asset => {
      const file = { filename: asset.filename, content: await assetBytes(asset), contentType: asset.mediaType };
      const inline = { ...file, cid: asset.id + '@publications', contentDisposition: 'inline' as const };
      return asset.placement === 'BOTH' ? [inline, file] : [asset.placement === 'INLINE' ? inline : file];
    }))).flat();
  } catch {
    log.warn({ jobId: job.id }, 'Provider configuration or attachment unavailable');
    await db.emailJob.updateMany({
      where: { id: job.id, owner: job.owner, status: 'CLAIMED' },
      data: { status: 'FAILED', owner: null, leaseUntil: null, lastCode: 'PREPARATION_FAILED' },
    });
    return true;
  }
  const prepared = await prepare(job);
  if (!prepared) return true;

  let result: Outcome;
  try {
    const text = prepared.publication.body + (prepared.unsubscribe ? '\n\nUnsubscribe: ' + prepared.unsubscribe : '');
    const inline = attachments.filter(file => file.cid);
    const html = inline.length
      ? '<div>' + escapeHtml(text).replace(/\r?\n/g, '<br>') + inline.map(file =>
        '<p><img style="max-width:100%;height:auto" src="cid:' + file.cid + '" alt="' + escapeHtml(file.filename) + '"></p>').join('') + '</div>'
      : undefined;
    result = await provider.send({
      to: job.email, subject: prepared.publication.subject,
      text, html,
      messageId: '<' + job.id + '@' + new URL(config.APP_URL).hostname + '>',
      attachments, unsubscribe: prepared.unsubscribe,
    });
  } catch {
    result = { status: 'UNCERTAIN', code: 'PROVIDER_OUTCOME_UNKNOWN' };
  }
  const retry = result.status === 'RETRY' && prepared.attempt < prepared.maxAttempts;
  const status = result.status === 'RETRY' ? (retry ? 'PENDING' : 'FAILED') : result.status;
  await db.$transaction(async tx => {
    const changed = await tx.emailJob.updateMany({
      where: { id: job.id, owner: job.owner, status: { in: ['SUBMITTING', 'UNCERTAIN'] } },
      data: {
        status, owner: null, leaseUntil: null, lastCode: result.code,
        availableAt: retry ? new Date(Date.now() + retryDelay(prepared.attempt)) : undefined,
      },
    });
    if (changed.count && status !== 'PENDING') await audit(tx, null, 'email.' + status.toLowerCase(), job.id, { code: result.code });
  });
  return true;
}

export async function runBatch(shouldContinue = () => true) {
  await recover();
  await db.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  await db.sendPermit.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 86400000) } } });
  for (let index = 0; index < 24 && shouldContinue(); index++) {
    if (!await processOne()) break;
  }
}
