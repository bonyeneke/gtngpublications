import { describe, expect, it } from 'vitest';
import type { Publication } from '@prisma/client';
import { csv, eligible } from '../src/modules/contacts.js';
import { classifySMTP } from '../src/modules/providers.js';
import { recoveredStatus, retryDelay } from '../src/modules/queue.js';
import { reviewChanges } from '../src/modules/approval.js';
import { hashPassword } from '../src/modules/authentication.js';

describe('recipient policy', () => {
  const external = { kind: 'EXTERNAL', email: 'pat@outside.example.test', consent: true, active: true, unsubscribedAt: null } as const;
  it('requires both the internal classification and an allowed domain', () => {
    expect(eligible('INTERNAL_ONLY', external)).toBe(false);
    expect(eligible('INTERNAL_ONLY', { ...external, kind: 'INTERNAL' })).toBe(false);
    expect(eligible('INTERNAL_ONLY', { ...external, email: 'pat@staff.example.test' })).toBe(false);
    expect(eligible('INTERNAL_ONLY', { ...external, kind: 'INTERNAL', email: 'pat@staff.example.test' })).toBe(true);
  });
  it('enforces active status, external consent and suppression', () => {
    expect(eligible('INTERNAL_AND_EXTERNAL', external)).toBe(true);
    expect(eligible('INTERNAL_AND_EXTERNAL', { ...external, consent: false })).toBe(false);
    expect(eligible('INTERNAL_AND_EXTERNAL', { ...external, active: false })).toBe(false);
    expect(eligible('INTERNAL_AND_EXTERNAL', { ...external, unsubscribedAt: new Date() })).toBe(false);
  });
  it('quotes fields and neutralises spreadsheet formulas', () => {
    expect(csv([['Name "A", B', '=1+1']])).toBe('"Name ""A"", B","\'=1+1"');
  });
});
describe('approval and credentials', () => {
  it('blocks authors from approving or rejecting their own revision', () => {
    const publication = { status: 'REVIEW', authorId: 'author', revision: 2 } as Publication;
    expect(() => reviewChanges(publication, 'author', { decision: 'APPROVED', revision: 2 })).toThrow('different user');
    expect(() => reviewChanges(publication, 'reviewer', { decision: 'APPROVED', revision: 1 })).toThrow('no longer current');
    expect(reviewChanges(publication, 'reviewer', { decision: 'APPROVED', revision: 2 }).status).toBe('APPROVED');
  });
  it('salts password hashes independently', async () => {
    const first = await hashPassword('synthetic password');
    expect(first).toMatch(/^[a-f0-9]{48}:[a-f0-9]{128}$/);
    expect(await hashPassword('synthetic password')).not.toBe(first);
  });
});
describe('SMTP outcomes', () => {
  it('retries explicit transient responses and quarantines ambiguous outcomes', () => {
    expect(classifySMTP({ responseCode: 421 }).status).toBe('RETRY');
    expect(classifySMTP({ responseCode: 550 }).status).toBe('FAILED');
    expect(classifySMTP({ code: 'ETIMEDOUT', command: 'DATA' }).status).toBe('UNCERTAIN');
    expect(recoveredStatus('CLAIMED')).toBe('PENDING');
    expect(recoveredStatus('SUBMITTING')).toBe('UNCERTAIN');
    expect([retryDelay(1), retryDelay(2), retryDelay(3), retryDelay(99)]).toEqual([30000, 60000, 120000, 3600000]);
  });
});
