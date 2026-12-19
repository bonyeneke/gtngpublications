import nodemailer, { type Transporter } from 'nodemailer';
import { z } from 'zod';
import { config } from '../core.js';

export const providerNames = ['smtp', 'godaddy', 'ses', 'brevo', 'sendgrid'] as const;
export type ProviderName = typeof providerNames[number];
export interface Message {
  to: string;
  subject: string;
  text: string;
  messageId: string;
  html?: string;
  attachments: { filename: string; content: Buffer; contentType?: string; cid?: string; contentDisposition?: "inline" | "attachment" }[];
  unsubscribe?: string;
}
export type Outcome = { status: 'ACCEPTED' | 'SIMULATED' | 'FAILED' | 'UNCERTAIN' | 'RETRY'; code: string };
export interface EmailProvider {
  send(message: Message): Promise<Outcome>;
}

// Only an explicit negative SMTP response establishes that the server declined submission.
export function classifySMTP(error: unknown): Outcome {
  if (error && typeof error === 'object' && 'responseCode' in error) {
    const status = Number(error.responseCode);
    if (status >= 400 && status < 500) return { status: 'RETRY', code: 'SMTP_' + status };
    if (status >= 500 && status < 600) return { status: 'FAILED', code: 'SMTP_' + status };
  }
  return { status: 'UNCERTAIN', code: 'SMTP_OUTCOME_UNKNOWN' };
}
class SMTPAdapter implements EmailProvider {
  private transport: Transporter;
  private from: string;

  constructor(prefix: string) {
    const values = z.object({
      host: z.string().min(1), port: z.coerce.number().int().min(1).max(65535),
      security: z.enum(['tls', 'starttls']), from: z.email(),
      user: z.string().min(1).optional(), password: z.string().min(1).optional(),
    }).parse({
      host: process.env[prefix + '_HOST'], port: process.env[prefix + '_PORT'] ?? '587',
      security: process.env[prefix + '_SECURITY'] ?? 'starttls',
      from: process.env[prefix + '_FROM'], user: process.env[prefix + '_USER'] || undefined,
      password: process.env[prefix + '_PASSWORD'] || undefined,
    });
    if (Boolean(values.user) !== Boolean(values.password)) throw new Error('SMTP credentials must be configured together');
    this.from = values.from;
    this.transport = nodemailer.createTransport({
      host: values.host, port: values.port, secure: values.security === 'tls',
      requireTLS: values.security === 'starttls',
      auth: values.user ? { user: values.user, pass: values.password } : undefined,
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
      disableFileAccess: true, disableUrlAccess: true,
    });
  }

  async send({ unsubscribe, ...message }: Message): Promise<Outcome> {
    try {
      const result = await this.transport.sendMail({
        ...message, from: this.from,
        headers: unsubscribe ? { 'List-Unsubscribe': '<' + unsubscribe + '>' } : undefined,
      });
      return result.accepted?.length === 1
        ? { status: 'ACCEPTED', code: 'SMTP_ACCEPTED' }
        : { status: 'UNCERTAIN', code: 'SMTP_NO_ACCEPTANCE' };
    } catch (error) {
      return classifySMTP(error);
    }
  }
}
class GoDaddyAdapter extends SMTPAdapter {
  constructor() { super('GODADDY'); }
}
const factories: Record<ProviderName, () => EmailProvider> = {
  smtp: () => new SMTPAdapter('SMTP'),
  godaddy: () => new GoDaddyAdapter(),
  ses: () => new SMTPAdapter('SES'),
  brevo: () => new SMTPAdapter('BREVO'),
  sendgrid: () => new SMTPAdapter('SENDGRID'),
};
const adapters = new Map<string, EmailProvider>();
export function getProvider(mode: string, name: string | null): EmailProvider | undefined {
  if (mode === 'simulate') return { async send() { return { status: 'SIMULATED', code: 'SIMULATED' }; } };
  if (config.MAIL_MODE !== 'live' || !name || !providerNames.includes(name as ProviderName)) return;
  if (!adapters.has(name)) adapters.set(name, factories[name as ProviderName]());
  return adapters.get(name);
}
