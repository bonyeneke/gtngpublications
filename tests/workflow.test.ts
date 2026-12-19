import { once } from 'node:events';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { db, token } from '../src/core.js';
import { hashPassword } from '../src/modules/authentication.js';
import { claim, processOne, recover, withinLimits } from '../src/modules/queue.js';

const url = process.env.TEST_DATABASE_URL;
if (url && !new URL(url).pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL database must end in _test');

describe.skipIf(!url)('MySQL and Express integration', () => {
  let server: Server;
  let base: string;
  const secret = 'Synthetic-local-123!';
  const staff = 'staff@staff.example.test';
  const reader = 'reader@outside.example.test';
  let internalId: string;
  let externalId: string;
  let externalToken: string;

  beforeAll(async () => {
    await db.auditLog.deleteMany();
    await db.emailJob.deleteMany();
    await db.asset.deleteMany();
    await db.publication.deleteMany();
    await db.membership.deleteMany();
    await db.distributionGroup.deleteMany();
    await db.contact.deleteMany();
    await db.session.deleteMany();
    await db.user.deleteMany();
    await db.sendPermit.deleteMany();
    await db.setting.upsert({ where: { id: 1 }, update: { paused: false, perMinute: 10 }, create: { id: 1 } });
    const passwordHash = await hashPassword(secret);
    await db.user.createMany({ data: [
      { email: 'admin@staff.example.test', name: 'Admin', passwordHash, role: 'ADMIN' },
      { email: 'reviewer@staff.example.test', name: 'Reviewer', passwordHash, role: 'APPROVER' },
    ] });
    externalToken = token();
    internalId = (await db.contact.create({ data: { email: staff, name: 'Staff', kind: 'INTERNAL', unsubscribeToken: token() } })).id;
    externalId = (await db.contact.create({ data: { email: reader, name: 'Reader', kind: 'EXTERNAL', consent: true, unsubscribeToken: externalToken } })).id;
    server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Server did not bind');
    base = 'http://127.0.0.1:' + address.port;
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await db.$disconnect();
  });

  function client() {
    let cookie = '';
    let csrf = '';
    return {
      async call(path: string, method = 'GET', data?: unknown, withCsrf = true) {
        const form = data instanceof FormData;
        const headers: Record<string, string> = { cookie };
        if (withCsrf) headers['x-csrf-token'] = csrf;
        if (data && !form) headers['content-type'] = 'application/json';
        const response = await fetch(base + path, { method, headers, body: form ? data : data ? JSON.stringify(data) : undefined });
        const setCookie = response.headers.get('set-cookie');
        if (setCookie) cookie = setCookie.split(';')[0];
        const body = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.arrayBuffer();
        if (body.csrf) csrf = body.csrf;
        return { status: response.status, body, setCookie };
      },
    };
  }
  async function login(email: string) {
    const session = client();
    const opened = await session.call('/api/auth/session');
    expect(opened.setCookie).toContain('HttpOnly');
    expect((await session.call('/api/auth/login', 'POST', { email, password: secret })).status).toBe(200);
    return session;
  }
  async function authored(admin: ReturnType<typeof client>, reviewer: ReturnType<typeof client>, audience?: string) {
    const draft = await admin.call('/api/publications', 'POST', { title: 'Monthly review', subject: 'Monthly review', body: 'Synthetic content', audience });
    expect(draft.status).toBe(201);
    const path = '/api/publications/' + draft.body.id;
    expect((await admin.call(path + '/distribute', 'POST', { all: true })).status).toBe(409);
    expect((await admin.call(path + '/submit', 'POST')).status).toBe(204);
    const row = await admin.call(path);
    const decision = { decision: 'APPROVED', revision: row.body.revision };
    expect((await admin.call(path + '/review', 'POST', decision)).status).toBe(403);
    expect((await reviewer.call(path + '/review', 'POST', decision)).status).toBe(204);
    return { path, id: draft.body.id, audience: draft.body.audience };
  }

  it('guards routes, validates approval, deduplicates and sends only to eligible staff', async () => {
    const admin = await login('admin@staff.example.test');
    const reviewer = await login('reviewer@staff.example.test');
    expect((await reviewer.call('/api/settings')).status).toBe(403);
    expect((await reviewer.call('/api/publications', 'POST', {})).status).toBe(403);
    expect((await admin.call('/api/users', 'POST', {}, false)).status).toBe(403);
    expect((await admin.call('/api/contacts/internal', 'POST', { name: 'Outside', email: 'outsider@elsewhere.test' })).status).toBe(400);
    const draft = await authored(admin, reviewer);
    expect(draft.audience).toBe('INTERNAL_ONLY');
    const group = await admin.call('/api/groups', 'POST', { name: 'Mixed', contactIds: [internalId, externalId] });
    const result = await admin.call(draft.path + '/distribute', 'POST', { contactIds: [internalId, internalId, externalId], groupIds: [group.body.id] });
    expect(result.body).toEqual({ queued: 1, excluded: 1 });
    expect((await admin.call(draft.path + '/distribute', 'POST', { all: true })).status).toBe(409);
    expect(await processOne()).toBe(true);
    expect(await db.emailJob.findMany({ where: { publicationId: draft.id }, select: { email: true, status: true } }))
      .toEqual([{ email: staff, status: 'SIMULATED' }]);
  });
  it('requires a session for internal PDFs and rechecks unsubscribe after queue creation', async () => {
    const admin = await login('admin@staff.example.test');
    const reviewer = await login('reviewer@staff.example.test');
    const draft = await admin.call('/api/publications', 'POST', { title: 'Attachment', subject: 'Attachment', body: 'Private' });
    const data = new FormData();
    data.set('file', new Blob(['%PDF-1.4\nSynthetic'], { type: 'application/pdf' }), 'private.pdf');
    const asset = await admin.call('/api/publications/' + draft.body.id + '/assets', 'POST', data);
    expect(asset.status).toBe(201);
    const path = '/api/publications/' + draft.body.id + '/assets/' + asset.body.id;
    expect((await client().call(path)).status).toBe(401);
    expect((await admin.call(path)).status).toBe(200);
    const mixed = await authored(admin, reviewer, 'INTERNAL_AND_EXTERNAL');
    expect((await admin.call(mixed.path + '/distribute', 'POST', { all: true })).body.queued).toBe(2);
    const unsubscribe = '/unsubscribe/' + externalToken;
    expect((await client().call(unsubscribe)).status).toBe(200);
    expect((await db.contact.findUniqueOrThrow({ where: { id: externalId } })).consent).toBe(true);
    expect((await client().call(unsubscribe, 'POST')).status).toBe(200);
    await processOne();
    await processOne();
    const job = await db.emailJob.findFirstOrThrow({ where: { publicationId: mixed.id, contactId: externalId } });
    expect([job.status, job.attempts]).toEqual(['SKIPPED', 0]);
  });
  it('imports quoted CSV rows without changing existing recipients or revoked consent', async () => {
    const admin = await login('admin@staff.example.test');
    const path = '/api/contacts/external/import';
    const address = 'csv@outside.example.test';
    const source = 'email,name,organisation,consent\r\n' +
      address + ',"Casey, A.","Example, Inc",true\r\n' +
      address.toUpperCase() + ',Duplicate,Example,true';
    expect((await admin.call(path, 'POST', { source })).body).toEqual({ added: 1, skipped: 1 });
    const contact = await db.contact.findUniqueOrThrow({ where: { email: address } });
    expect([contact.name, contact.organisation]).toEqual(['Casey, A.', 'Example, Inc']);
    await admin.call('/api/subscriptions/' + contact.id, 'PATCH', { consent: false, reason: 'Test withdrawal of consent' });
    expect((await admin.call(path, 'POST', { source })).body).toEqual({ added: 0, skipped: 2 });
    expect((await db.contact.findUniqueOrThrow({ where: { id: contact.id } })).consent).toBe(false);
    const malformed = await admin.call(path, 'POST', { source: 'email,name\n' + address + ',Casey,extra' });
    expect(malformed.status).toBe(400);
  });

  it('uses competing claims safely and never requeues an interrupted submission', async () => {
    const admin = await login('admin@staff.example.test');
    const reviewer = await login('reviewer@staff.example.test');
    const draft = await authored(admin, reviewer);
    const timestamp = new Date(Date.now() + 3600000);
    await admin.call(draft.path + '/distribute', 'POST', { all: true, scheduledAt: timestamp.toISOString() });
    expect(await claim()).toBeUndefined();
    const claims = (await Promise.all([claim(timestamp), claim(timestamp), claim(timestamp)])).filter(Boolean);
    expect(claims).toHaveLength(1);
    const [job] = claims;
    expect(job?.status).toBe('CLAIMED');
    await recover(new Date(timestamp.getTime() + 121000));
    expect((await db.emailJob.findUniqueOrThrow({ where: { id: job!.id } })).status).toBe('PENDING');
    await db.emailJob.update({ where: { id: job!.id }, data: { status: 'SUBMITTING', leaseUntil: new Date(0) } });
    await recover();
    expect((await db.emailJob.findUniqueOrThrow({ where: { id: job!.id } })).status).toBe('UNCERTAIN');
    expect(await claim(timestamp)).toBeUndefined();
  });
  it('defers throttled jobs, supports pause and resume, and cancels pending jobs', async () => {
    const admin = await login('admin@staff.example.test');
    const reviewer = await login('reviewer@staff.example.test');
    const draft = await authored(admin, reviewer);
    await admin.call(draft.path + '/distribute', 'POST', { all: true });
    expect((await admin.call(draft.path + '/control', 'POST', { action: 'pause' })).status).toBe(204);
    expect(await claim()).toBeUndefined();
    expect((await admin.call(draft.path + '/control', 'POST', { action: 'resume' })).status).toBe(204);
    await admin.call('/api/settings', 'PATCH', { perMinute: 1 });
    const now = new Date();
    await db.sendPermit.create({ data: { createdAt: now } });
    const settings = await db.setting.findUniqueOrThrow({ where: { id: 1 } });
    expect((await withinLimits(db, settings, now)).getTime()).toBe(now.getTime() + 60000);
    await processOne();
    const job = await db.emailJob.findFirstOrThrow({ where: { publicationId: draft.id } });
    expect([job.status, job.attempts]).toEqual(['PENDING', 0]);
    expect(job.availableAt.getTime()).toBeGreaterThan(Date.now());
    await admin.call(draft.path + '/control', 'POST', { action: 'cancel' });
    expect((await db.emailJob.findUniqueOrThrow({ where: { id: job.id } })).lastCode).toBe('CANCELLED');
  });
});
