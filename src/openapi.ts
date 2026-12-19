import { z } from 'zod';

const text = z.string();
const identifier = z.uuid();
const identifiers = z.array(identifier);
const revision = z.number().int().nonnegative();
const audience = z.enum(['INTERNAL_ONLY', 'INTERNAL_AND_EXTERNAL']);
const publication = z.object({ title: text, category: text.optional(), subject: text, body: text, audience: audience.optional() });
const template = z.object({ name: text, subject: text, body: text });
const group = z.object({ name: text, contactIds: identifiers });
const role = z.enum(['ADMIN', 'EDITOR', 'APPROVER', 'DISTRIBUTOR', 'AUDITOR']);
const contact = z.object({ name: text, email: z.email(), organisation: text.optional(), active: z.boolean().optional(), consent: z.boolean().optional() });
const user = z.object({ name: text, email: z.email(), password: text, role });
const settings = z.object({
  provider: z.enum(['smtp', 'godaddy', 'ses', 'brevo', 'sendgrid']),
  perMinute: z.number(), perHour: z.number(), perDay: z.number(), perInterval: z.number(),
  intervalMinutes: z.number(), maxAttempts: z.number(), paused: z.boolean(),
}).partial();
const paths: Record<string, Record<string, unknown>> = {};
function operation(method: string, path: string, summary: string, body?: z.ZodType, options: { public?: boolean; upload?: boolean; status?: number } = {}) {
  const mutating = method !== 'get';
  const parameters: unknown[] = [...path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({
    name, in: 'path', required: true, schema: { type: 'string', format: 'uuid' },
  }));
  if (mutating) parameters.push({ name: 'X-CSRF-Token', in: 'header', required: true, schema: { type: 'string' } });
  const requestBody = options.upload ? { required: true, content: { 'multipart/form-data': { schema: {
    type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' }, placement: { type: 'string', enum: ['ATTACHMENT', 'INLINE', 'BOTH'], default: 'ATTACHMENT' } },
  } } } } : body && { required: true, content: { 'application/json': { schema: z.toJSONSchema(body) } } };
  const status = options.status ?? 200;
  (paths[path] ??= {})[method] = {
    summary, tags: [path.split('/')[2] || 'health'], parameters, requestBody,
    security: options.public ? [] : [{ session: [] }],
    responses: {
      [status]: { description: status === 204 ? 'Completed' : 'Successful response' },
      400: { description: 'Invalid input' }, 401: { description: 'Sign-in required' },
      403: { description: 'Permission or CSRF check failed' }, 404: { description: 'Resource not found' },
      409: { description: 'Conflicting state' },
    },
  };
}

operation('get', '/health', 'Database readiness', undefined, { public: true });
operation('get', '/api/auth/session', 'Get session and CSRF token', undefined, { public: true });
operation('post', '/api/auth/login', 'Sign in and rotate session', z.object({ email: z.email(), password: text }));
operation('post', '/api/auth/logout', 'Sign out', undefined, { status: 204 });
operation('post', '/api/auth/password', 'Change own password', z.object({ current: text, password: text }), { status: 204 });
operation('get', '/api/users', 'List user accounts');
operation('post', '/api/users', 'Create user account', user, { status: 201 });
operation('patch', '/api/users/{id}', 'Update user account', user.omit({ email: true }).extend({ active: z.boolean() }).partial());
for (const kind of ['internal', 'external']) {
  const path = '/api/contacts/' + kind;
  operation('get', path, 'List contacts');
  operation('post', path, 'Create contact', contact, { status: 201 });
  operation('patch', path + '/{id}', 'Edit contact', contact.omit({ email: true, consent: true }).partial());
  operation('get', path + '/export', 'Download contacts CSV');
  operation('post', path + '/import', 'Import contacts CSV', z.object({ source: text }));
}
for (const [path, schema] of [['/api/groups', group], ['/api/templates', template]] as const) {
  operation('get', path, 'List records');
  operation('post', path, 'Create record', schema, { status: 201 });
  operation('put', path + '/{id}', 'Update record', schema);
  operation('delete', path + '/{id}', 'Remove record', undefined, { status: 204 });
}
operation('get', '/api/publications', 'List publications');
operation('post', '/api/publications', 'Create draft', publication, { status: 201 });
operation('get', '/api/publications/{id}', 'Read publication and attachment metadata');
operation('patch', '/api/publications/{id}', 'Edit draft', publication.partial().extend({ revision }));
operation('post', '/api/publications/{id}/submit', 'Submit for independent review', undefined, { status: 204 });
operation('post', '/api/publications/{id}/review', 'Approve or reject', z.object({ decision: z.enum(['APPROVED', 'REJECTED']), revision, note: text.optional() }), { status: 204 });
operation('post', '/api/publications/{id}/distribute', 'Schedule approved publication', z.object({ all: z.boolean().optional(), groupIds: identifiers.optional(), contactIds: identifiers.optional(), scheduledAt: z.iso.datetime({ offset: true }).optional() }), { status: 201 });
operation('post', '/api/publications/{id}/control', 'Pause, resume or cancel', z.object({ action: z.enum(['pause', 'resume', 'cancel']) }), { status: 204 });
operation('post', '/api/publications/{id}/assets', 'Upload private PDF or image', undefined, { upload: true, status: 201 });
operation('get', '/api/publications/{id}/assets/{assetId}', 'Download authenticated attachment');
operation('delete', '/api/publications/{id}/assets/{assetId}', 'Remove attachment', undefined, { status: 204 });
operation('get', '/api/settings', 'Get delivery settings');
operation('patch', '/api/settings', 'Edit delivery settings', settings);
operation('get', '/api/reports', 'Get queue counts by status');
operation('get', '/api/reports/publication/{id}', 'Get recipient delivery outcomes');
operation('get', '/api/reports/publication/{id}/export', 'Export delivery report CSV');
operation('post', '/api/reports/jobs/{id}/resolve', 'Record provider-confirmed uncertain outcome', z.object({ status: z.enum(['ACCEPTED', 'FAILED']), reason: text }), { status: 204 });
operation('get', '/api/audit', 'List recent audit events');
operation('patch', '/api/subscriptions/{id}', 'Record suppression or renewed consent', z.object({ consent: z.boolean(), reason: text }), { status: 204 });

export const spec = {
  openapi: '3.1.0',
  info: { title: 'Publications 2.0', version: '2.0.0', description: 'Call GET /api/auth/session before login. Use its CSRF token with mutations. Refresh the session after login. Public unsubscribe links are capability URLs sent to external contacts.' },
  paths, components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'publications_session' } } },
};
