import { createHash, scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { audit, config, db, email, Problem, same, token } from '../core.js';

const derive = promisify(scrypt);
export const password = z.string().min(12).max(128);
export async function hashPassword(value: string) {
  const salt = randomBytes(24).toString('hex');
  return salt + ':' + (await derive(value, salt, 64) as Buffer).toString('hex');
}
const fallback = '0'.repeat(48) + ':' + '0'.repeat(128);
async function verify(value: string, hash: string) {
  const [salt, key] = hash.split(':');
  return timingSafeEqual(await derive(value, salt, 64) as Buffer, Buffer.from(key, 'hex'));
}

// An identity provider authenticates an existing account. Session issuance and authorization are shared.
interface IdentityProvider {
  authenticate(address: string, secret: string): Promise<string | undefined>;
}
const localProvider: IdentityProvider = {
  async authenticate(address, secret) {
    const user = await db.user.findUnique({ where: { email: address } });
    const valid = await verify(secret, user?.passwordHash ?? fallback);
    if (valid && user?.active) return user.id;
  },
};

const cookie = 'publications_session';
const flags = { httpOnly: true, secure: config.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/' };
const digest = (raw: string) => createHash('sha256').update(raw).digest('hex');
function sessionId(req: Request) {
  const raw = (req.headers.cookie ?? '').match(/(?:^|;\s*)publications_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return raw && digest(raw);
}
async function newSession(res: Response, userId?: string) {
  const raw = token();
  const maxAge = userId ? 8 * 3600000 : 30 * 60000;
  const session = await db.session.create({ data: { id: digest(raw), userId, csrf: token(), expiresAt: new Date(Date.now() + maxAge) } });
  res.cookie(cookie, raw, { ...flags, maxAge });
  return session;
}
export const sessionContext: RequestHandler = async (req, res, next) => {
  const sessionKey = sessionId(req);
  if (sessionKey) {
    const session = await db.session.findUnique({ where: { id: sessionKey }, include: { user: true } });
    if (session && session.expiresAt > new Date() && (!session.user || session.user.active)) {
      res.locals.session = session;
      res.locals.user = session.user && { id: session.user.id, name: session.user.name, role: session.user.role };
    }
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('origin');
    const csrf = req.get('x-csrf-token');
    if ((origin && origin !== new URL(config.APP_URL).origin) || !csrf || !res.locals.session || !same(csrf, res.locals.session.csrf)) {
      throw new Problem(403, 'Invalid CSRF token or origin');
    }
  }
  next();
};

export const authentication = Router();
authentication.get('/session', async (_req, res) => {
  const session = res.locals.session ?? await newSession(res);
  res.json({ user: res.locals.user ?? null, csrf: session.csrf, mode: config.MAIL_MODE });
});
authentication.post('/login', rateLimit({ windowMs: 15 * 60000, limit: 15 }), async (req, res) => {
  const data = z.object({ email, password: z.string().min(1).max(128) }).parse(req.body);
  const userId = await localProvider.authenticate(data.email, data.password);
  if (!userId) throw new Problem(401, 'Invalid email or password');
  await db.session.deleteMany({ where: { id: res.locals.session.id } });
  const session = await newSession(res, userId);
  await audit(db, userId, 'auth.login', userId);
  res.json({ csrf: session.csrf });
});
authentication.post('/logout', async (_req, res) => {
  await db.session.deleteMany({ where: { id: res.locals.session.id } });
  res.clearCookie(cookie, flags).sendStatus(204);
});
authentication.post('/password', async (req, res) => {
  const user = res.locals.user;
  if (!user) throw new Problem(401, 'Sign in required');
  const data = z.object({ current: z.string().min(1).max(128), password }).parse(req.body);
  const account = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  if (!await verify(data.current, account.passwordHash)) throw new Problem(403, 'Current password is incorrect');
  const passwordHash = await hashPassword(data.password);
  await db.$transaction(async tx => {
    const changed = await tx.user.updateMany({ where: { id: user.id, passwordHash: account.passwordHash }, data: { passwordHash } });
    if (!changed.count) throw new Problem(409, 'Password changed concurrently');
    await tx.session.deleteMany({ where: { userId: user.id } });
    await audit(tx, user.id, 'auth.password_changed', user.id);
  });
  res.clearCookie(cookie, flags).sendStatus(204);
});
