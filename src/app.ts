import express, { type ErrorRequestHandler } from 'express';
import { resolve } from 'node:path';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swagger from 'swagger-ui-express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { config, db, log, Problem } from './core.js';
import { authentication, sessionContext } from './modules/authentication.js';
import { users } from './modules/users.js';
import { contactRouter } from './modules/contacts.js';
import { groups } from './modules/groups.js';
import { templates } from './modules/templates.js';
import { publicSubscriptions, subscriptions } from './modules/subscriptions.js';
import { publications } from './modules/publications.js';
import { auditLogs } from './modules/audit.js';
import { reports } from './modules/reports.js';
import { settings } from './modules/settings.js';
import { spec } from './openapi.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY_HOPS);
  app.use(pinoHttp({
    logger: log,
    serializers: { req: request => ({ id: request.id, method: request.method, url: request.url?.replace(/\/unsubscribe\/.*/, '/unsubscribe/[redacted]') }) },
  }));
  app.use(helmet({ contentSecurityPolicy: {
    directives: { upgradeInsecureRequests: config.NODE_ENV === 'production' ? [] : null },
  }, strictTransportSecurity: config.NODE_ENV === 'production' ? undefined : false }));
  app.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT id FROM Setting WHERE id = 1`.then(rows => {
        if (!Array.isArray(rows) || !rows.length) throw new Error('Settings missing');
      });
      res.json({ status: 'ok', worker: config.WORKER_ENABLED === 'true', mail: config.MAIL_MODE });
    } catch {
      res.status(503).json({ status: 'unready' });
    }
  });
  app.use('/unsubscribe', publicSubscriptions);
  app.get('/openapi.json', (_req, res) => res.json(spec));
  app.use('/docs', helmet.contentSecurityPolicy({
    directives: { styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'] },
  }), swagger.serve, swagger.setup(spec, { swaggerOptions: { persistAuthorization: false } }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use('/api', express.json({ limit: '2mb' }), sessionContext);
  app.use('/api/auth', authentication);
  app.use('/api/users', users);
  app.use('/api/contacts/internal', contactRouter('INTERNAL'));
  app.use('/api/contacts/external', contactRouter('EXTERNAL'));
  app.use('/api/groups', groups);
  app.use('/api/templates', templates);
  app.use('/api/publications', publications);
  app.use('/api/subscriptions', subscriptions);
  app.use('/api/reports', reports);
  app.use('/api/settings', settings);
  app.use('/api/audit', auditLogs);
  app.use('/api', (_req, _res, next) => next(new Problem(404, 'API route not found')));
  const webRoot = resolve('dist/web');
  app.use('/assets', express.static(resolve(webRoot, 'assets'), { index: false }));
  app.get('/', (_req, res) => res.sendFile(resolve(webRoot, 'index.html')));

  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) { next(error); return; }
    if (error instanceof Problem) { res.status(error.status).json({ error: error.message }); return; }
    if (error instanceof ZodError) {
      res.status(400).json({ error: error.issues.map(issue => [issue.path.join('.'), issue.message].filter(Boolean).join(' — ')).join('; ') }); return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') { res.status(404).json({ error: 'Record not found' }); return; }
      if (['P2002', 'P2003', 'P2034'].includes(error.code)) { res.status(409).json({ error: 'Conflicting record or concurrent update' }); return; }
    }
    if (error.name === 'MulterError' || error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      res.status(400).json({ error: 'Invalid request body or attachment size' }); return;
    }
    log.error({ type: error.name, code: error.code }, 'Request failed');
    res.status(500).json({ error: 'Internal server error' });
  };
  app.use(errors);
  return app;
}
