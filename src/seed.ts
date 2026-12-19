import { z } from 'zod';
import { config, db, email, label, token } from './core.js';
import { hashPassword, password } from './modules/authentication.js';

try {
  await db.setting.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  const adminEmail = email.parse(process.env.BOOTSTRAP_ADMIN_EMAIL);
  const adminName = label.parse(process.env.BOOTSTRAP_ADMIN_NAME ?? 'Administrator');
  const passwordHash = await hashPassword(password.parse(process.env.BOOTSTRAP_ADMIN_PASSWORD));
  const admin = await db.user.upsert({
    where: { email: adminEmail }, create: { email: adminEmail, name: adminName, passwordHash, role: 'ADMIN' }, update: {},
  });
  if (admin.role !== 'ADMIN' || !admin.active) throw new Error('Bootstrap email belongs to a non-active administrator account');
  if (process.env.SEED_DEMO === 'true') {
    if (config.NODE_ENV === 'production' || config.MAIL_MODE === 'live') throw new Error('Synthetic seed requires non-production simulation');
    const domain = config.INTERNAL_DOMAINS.split(',')[0].trim();
    const reviewEmail = 'reviewer@' + domain;
    await db.user.upsert({
      where: { email: reviewEmail }, update: {},
      create: { email: reviewEmail, name: 'Demo Reviewer', role: 'APPROVER', passwordHash: await hashPassword(password.parse(process.env.BOOTSTRAP_REVIEWER_PASSWORD)) },
    });
    for (const contact of [
      { email: 'alex@' + domain, name: 'Alex Morgan', kind: 'INTERNAL' as const },
      { email: 'sam@' + domain, name: 'Sam Taylor', kind: 'INTERNAL' as const },
      { email: 'jordan@reader.example.test', name: 'Jordan Patel', kind: 'EXTERNAL' as const },
    ]) {
      await db.contact.upsert({ where: { email: contact.email }, update: {}, create: { ...contact, consent: true, unsubscribeToken: token() } });
    }
  }
  console.info('Bootstrap completed');
} finally {
  await db.$disconnect();
}
