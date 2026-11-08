import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { dependencyErrors, itemDependencyIds, responseError, verificationError } from './item-resolution';
import type { CloseSession, ItemStatusAudit } from './types';

const requestSchema = z.object({
  session: z.custom<CloseSession>(v => !!v && typeof v === 'object' && typeof v.id === 'string' &&
    !!v.result && Array.isArray(v.result.flaggedItems) && Array.isArray(v.result.proposedJournalEntries) && Array.isArray(v.result.trialBalanceAccounts)),
  itemId: z.string().min(1),
  newStatus: z.enum(['Resolved', 'Reopened']),
  response: z.string().max(10000),
  evidence: z.array(z.string().max(2000)).max(50),
  reason: z.string().max(2000).optional(),
});

export const verifyItemDecision = createServerFn({ method: 'POST' })
  .inputValidator(input => requestSchema.parse(input))
  .handler(async ({ data }): Promise<{ audit: ItemStatusAudit | null; error: string | null }> => {
    const { getSessionUser } = await import('./auth.server');
    const user = await getSessionUser();
    if (!user) return { audit: null, error: 'Your Lovable identity is unavailable. Open this app while signed in to Lovable.' };
    const item = data.session.result?.flaggedItems.find(i => i.id === data.itemId && i.closeSessionId === data.session.id);
    if (!item) return { audit: null, error: 'Open Item not found in this session.' };
    if (data.newStatus === item.status) return { audit: null, error: 'This item already has that status.' };
    if (data.newStatus === 'Reopened' && !data.reason?.trim()) return { audit: null, error: 'Enter a reason for reopening.' };
    let verification: ItemStatusAudit['verification'];
    if (data.newStatus === 'Resolved') {
      const error = responseError(data.response, item);
      if (error) return { audit: null, error };
      const dependencies = dependencyErrors(item, data.session);
      if (dependencies.length) return { audit: null, error: dependencies.join('; ') };
      if (item.blocksApproval) {
        // Never fetch a browser-supplied URL. Server-owned configuration prevents SSRF.
        const url = process.env['OPEN_ITEMS_VERIFICATION_URL'] ?? 'https://kiaitest.app.n8n.cloud/webhook/month-end-resolve-item';
        const dependencyIds = itemDependencyIds(item, data.session);
        try {
          const response = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'verify_resolution', closeSessionId: data.session.id, flaggedItemId: item.id,
              itemId: item.itemId ?? item.id, companyName: data.session.companyName, accountingPeriod: data.session.accountingPeriod,
              accountantResponse: data.response, userId: user.userId, supportingEvidence: data.evidence,
              flaggedItem: item, dependencyIds, flaggedItems: data.session.result?.flaggedItems,
              relevantSourceData: item.sourceReference ?? null, currentJournalEntries: data.session.result?.proposedJournalEntries,
              trialBalanceAccounts: data.session.result?.trialBalanceAccounts }),
          });
          if (!response.ok) return { audit: null, error: 'Accounting verification failed. The item remains unresolved.' };
          const result: unknown = await response.json();
          const verificationIssue = verificationError(result, data.session.id, item.itemId ?? item.id, dependencyIds);
          if (verificationIssue) return { audit: null, error: verificationIssue };
          const confirmed = z.object({ evidence: z.array(z.string()) }).parse(result);
          verification = { verifiedAt: new Date().toISOString(), evidence: confirmed.evidence, dependencyIds };
        } catch {
          return { audit: null, error: 'Accounting verification is unavailable. The item remains unresolved; try again later.' };
        }
      }
    }
    return { error: null, audit: { id: crypto.randomUUID(), previousStatus: item.status, newStatus: data.newStatus,
      accountantResponse: data.newStatus === 'Reopened' ? item.accountantResponse : data.response.trim(),
      userId: user.userId, timestamp: new Date().toISOString(), supportingEvidence: data.evidence,
      reason: data.reason, verification } };
  });