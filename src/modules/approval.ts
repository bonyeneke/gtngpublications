import { z } from 'zod';
import type { Publication } from '@prisma/client';
import { Problem } from '../core.js';

export const decisionInput = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().trim().max(160).optional(),
  revision: z.number().int().nonnegative(),
});
export function reviewChanges(publication: Publication, actorId: string, data: z.infer<typeof decisionInput>) {
  if (publication.status !== 'REVIEW' || publication.revision !== data.revision) throw new Problem(409, 'Review is no longer current');
  if (publication.authorId === actorId) throw new Problem(403, 'A different user must review this publication');
  if (data.decision === 'REJECTED' && !data.note) throw new Problem(400, 'Enter a reason for rejection');
  return { status: data.decision, reviewedBy: actorId, reviewNote: data.note ?? null };
}
