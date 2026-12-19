import 'dotenv/config';
import { PrismaClient, type Prisma } from '@prisma/client';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import pino from 'pino';
import { z } from 'zod';

export const config = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().startsWith('mysql://'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  MAIL_MODE: z.enum(['simulate', 'live']).default('simulate'),
  WORKER_ENABLED: z.enum(['true', 'false']).default('true'),
  INTERNAL_DOMAINS: z.string().default('staff.example.test'),
  STORAGE_DIR: z.string().default(''),
}).parse(process.env);
if (config.MAIL_MODE === 'live' && config.NODE_ENV !== 'production') {
  throw new Error('Live mail requires NODE_ENV=production');
}
if (config.NODE_ENV === 'production' && !config.APP_URL.startsWith('https://')) {
  throw new Error('Production APP_URL must use HTTPS');
}
if (config.STORAGE_DIR) {
  const fromWebRoot = relative(resolve('dist/web'), config.STORAGE_DIR);
  if (!isAbsolute(config.STORAGE_DIR) || (!fromWebRoot.startsWith('..' + sep) && fromWebRoot !== '..')) {
    throw new Error('STORAGE_DIR must be an absolute directory outside the public web root');
  }
}
export const db = new PrismaClient();
export const log = pino({ level: process.env.LOG_LEVEL ?? 'info' });
export const token = () => randomBytes(32).toString('hex');
export const same = (a: string, b: string) =>
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const email = z.string().trim().toLowerCase().email().max(254);
export const id = z.string().uuid();
export const label = z.string().trim().min(1).max(160);
export const subject = label.refine(value => !/[\r\n]/.test(value), 'Subject must be one line');
export const content = z.string().trim().min(1).max(30000);
export class Problem extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const audit = (tx: Prisma.TransactionClient, actorId: string | null, action: string, targetId: string, detail?: Prisma.InputJsonValue) =>
  tx.auditLog.create({ data: { actorId, action, targetId, detail } });
