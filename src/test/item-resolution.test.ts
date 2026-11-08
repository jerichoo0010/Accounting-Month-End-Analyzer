import { describe, expect, it } from 'vitest';
import { applyItemDecision, dependencyErrors, responseError, verificationError } from '@/lib/item-resolution';
import { preserveFlaggedItemDecisions, repairFlaggedItemStatuses } from '@/lib/flagged-items';
import { approvalBlockers, normalizeProcessingResult } from '@/lib/normalize';
import type { CloseSession, ItemStatusAudit } from '@/lib/types';

function fixture(): CloseSession {
  const result = normalizeProcessingResult({ flaggedItems: [
    { itemId: 'hours', status: 'Open', title: 'Accrued hours', blocksApproval: true, relatedCandidateId: 'wages' },
    { itemId: 'tax', status: 'Open', title: 'Employer tax', blocksApproval: true, relatedCandidateId: 'payroll-tax', dependsOnCandidateIds: ['wages'] },
  ], trialBalanceAccounts: [], proposedJournalEntries: ['wages', 'payroll-tax'].map(candidateId => ({ candidateId,
    lines: [{ debit: 100, credit: 0 }, { debit: 0, credit: 100 }] })) }, 'session');
  return { id: 'session', companyName: 'Company', accountingPeriod: 'Period', createdAt: 'before', updatedAt: 'before',
    status: 'In Review', documentIds: [], editHistory: [], result };
}
function audit(overrides: Partial<ItemStatusAudit> = {}): ItemStatusAudit {
  return { id: 'decision', previousStatus: 'Open', newStatus: 'Resolved', accountantResponse: 'Verified hours against signed timesheets and the accrual schedule.',
    userId: 'user-123', timestamp: '2026-11-08T14:00:00Z', supportingEvidence: ['Timesheets'],
    verification: { verifiedAt: '2026-11-08T14:00:00Z', evidence: ['Hours reconciled'], dependencyIds: [] }, ...overrides };
}

describe('Open Item resolution safeguards', () => {
  it('requires meaningful justification, not generic resolution text', () => {
    for (const response of ['', 'Resolved by accountant', 'Resolved by accountant.', 'This issue has been resolved by accountant', 'Done']) expect(responseError(response)).not.toBeNull();
    expect(responseError(audit().accountantResponse)).toBeNull();
  });
  it('archives prior responses and clears the response when reopening', () => {
    const resolved = applyItemDecision(fixture(), 'hours', audit());
    const reopened = applyItemDecision(resolved, 'hours', audit({ id: 'reopen', previousStatus: 'Resolved', newStatus: 'Reopened', reason: 'New timesheet discrepancy' }));
    const item = reopened.result?.flaggedItems[0];
    expect(item?.accountantResponse).toBeNull();
    expect(item?.resolutionHistory?.[1]).toEqual(audit());
    expect(reopened.editHistory[0]?.itemStatusAudit?.reason).toBe('New timesheet discrepancy');
    expect(responseError(audit().accountantResponse, item)).not.toBeNull();
    expect(responseError('Rechecked corrected timesheets; the additional hours reconcile to the new accrual schedule.', item)).toBeNull();
  });
  it('requires a recorded reopening reason', () => {
    expect(() => applyItemDecision(applyItemDecision(fixture(), 'hours', audit()), 'hours', audit({ previousStatus: 'Resolved', newStatus: 'Reopened' }))).toThrow('reason');
  });
  it('does not resolve an approval blocker without verification', () => {
    expect(() => applyItemDecision(fixture(), 'hours', audit({ verification: undefined }))).toThrow('Server verification');
  });
  it('does not approve entries or clear the dependent payroll blocker', () => {
    const session = fixture();
    const updated = applyItemDecision(session, 'hours', audit());
    expect(updated.result?.proposedJournalEntries).toBe(session.result?.proposedJournalEntries);
    expect(updated.result?.trialBalanceAccounts).toBe(session.result?.trialBalanceAccounts);
    expect(updated.result?.flaggedItems[1]?.status).toBe('Open');
    const tax = session.result?.flaggedItems[1];
    if (!tax) throw new Error('missing tax');
    expect(dependencyErrors(tax, session)).toEqual(['Resolve prerequisite: Accrued hours']);
    expect(dependencyErrors(tax, updated)).toEqual([]);
    expect(() => applyItemDecision(session, 'tax', audit())).toThrow('prerequisite');
  });
  it('rejects missing dependencies and cycles', () => {
    const session = fixture(); const item = session.result?.flaggedItems[0];
    if (!item) throw new Error('missing item');
    expect(dependencyErrors({ ...item, dependsOnItemIds: ['missing'] }, session)).toEqual(['Missing dependency: missing']);
    item.dependsOnItemIds = ['hours'];
    expect(dependencyErrors(item, session)[0]).toContain('Circular');
  });
  it('revalidates entry dependencies even if the entry has no directly linked item', () => {
    const session = fixture();
    const entry = session.result?.proposedJournalEntries[1];
    if (!entry || !session.result) throw new Error('missing entry');
    entry.dependsOnCandidateIds = ['wages'];
    const items = session.result.flaggedItems.filter(item => item.itemId !== 'tax');
    expect(approvalBlockers(entry, items, session.result.proposedJournalEntries)).toEqual(['Resolve prerequisite: Accrued hours']);
  });
  it('retains decisions, evidence and history across retries, even omitted items', () => {
    const session = applyItemDecision(fixture(), 'hours', audit());
    const incoming = fixture().result?.flaggedItems ?? [];
    expect(preserveFlaggedItemDecisions(incoming, session)[0]?.resolutionHistory).toEqual([audit()]);
    const merged = preserveFlaggedItemDecisions(incoming, session);
    const repaired = repairFlaggedItemStatuses({ ...session, result: { ...session.result as NonNullable<CloseSession['result']>, flaggedItems: merged } });
    expect(repaired.result?.flaggedItems[0]?.status).toBe('Resolved');
    expect(preserveFlaggedItemDecisions([], session)[0]?.status).toBe('Resolved');
  });
  it('requires explicit matching service confirmation and dependency evidence', () => {
    expect(verificationError({ explanation: 'Looks correct', remainingQuestions: [] }, 'session', 'hours', [])).not.toBeNull();
    const result = { verified: true, issueAddressed: true, closeSessionId: 'session', itemId: 'hours', evidence: ['Verified authoritative timesheets'], validatedDependencyIds: ['wages'] };
    expect(verificationError(result, 'session', 'hours', ['wages'])).toBeNull();
    expect(verificationError(result, 'other', 'hours', [])).not.toBeNull();
    expect(verificationError(result, 'session', 'hours', ['missing'])).not.toBeNull();
  });
});