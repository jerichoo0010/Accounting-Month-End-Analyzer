import { describe, expect, it } from 'vitest';
import { classifyAccount, generateDraftStatements } from '@/lib/draft-statements';
import { normalizeProcessingResult } from '@/lib/normalize';
import type { CloseSession, ProcessingResult } from '@/lib/types';

export const greenlinePayload = {
  closeSessionId: 'c71f137f-0d84-4997-a95b-74793df07d2d',
  companyName: 'Greenline Landscape Co., LLC', accountingPeriod: 'September 2026', status: 'success',
  trialBalancePeriodBasis: 'monthly',
  trialBalanceAccounts: [
    { id: 'cash', accountNumber: '1000', accountName: 'Cash', accountType: 'Asset', normalBalance: 'Debit', unadjustedBalance: 10000 },
    { id: 'contra', accountNumber: '1500', accountName: 'Accumulated depreciation', accountType: 'Contra Asset', normalBalance: 'Credit', unadjustedBalance: 1000 },
    { id: 'payable', accountNumber: '2000', accountName: 'Payables', accountType: 'Liability', normalBalance: 'Credit', unadjustedBalance: 2000 },
    { id: 'equity', accountNumber: '3000', accountName: 'Retained earnings', accountType: 'Equity', normalBalance: 'Credit', unadjustedBalance: 4000 },
    { id: 'revenue', accountNumber: '4000', accountName: 'Revenue', accountType: 'Revenue', normalBalance: 'Credit', unadjustedBalance: 5000 },
    { id: 'expense', accountNumber: '6000', accountName: 'Expense', accountType: 'Expense', normalBalance: 'Debit', unadjustedBalance: 2000 },
  ],
  proposedJournalEntries: [1800, 2400, 2775, 277.5].map((amount, i) => ({
    id: `JE${i}`, candidateId: `JE${i}`, closeSessionId: 'c71f137f-0d84-4997-a95b-74793df07d2d', entryNumber: `JE${i}`, status: i > 1 ? 'Needs Review' : 'Proposed',
    totalDebit: amount, totalCredit: amount,
    lines: [{ accountId: 'expense', debit: amount, credit: 0 }, { accountId: 'payable', debit: 0, credit: amount }],
  })),
  flaggedItems: Array.from({ length: 9 }, (_, i) => ({ itemId: `F${i}`, title: `Review ${i}`, status: 'Unresolved', blocksApproval: i > 6, relatedCandidateId: i === 7 ? 'JE2' : i === 8 ? 'JE3' : undefined })),
  comparativeFinancialData: { priorYearMonthly: { revenue: 4200 } },
  beginningBalances: { accounts: { equity: 4000 } }, reportFormat: { incomeStatementTitle: 'Statement of Income' },
};
export function greenlineSession(normalized = false): CloseSession {
  return { id: greenlinePayload.closeSessionId, companyName: greenlinePayload.companyName, accountingPeriod: greenlinePayload.accountingPeriod, status: 'In Review', createdAt: '2026-09-30', updatedAt: '2026-09-30', documentIds: [], editHistory: [], result: normalized ? normalizeProcessingResult(structuredClone(greenlinePayload), greenlinePayload.closeSessionId) : { ...structuredClone(greenlinePayload), moneyUnit: 'USD' } as unknown as ProcessingResult };
}

describe('draft financial statement scenarios', () => {
  it('applies exactly $7,252.50 proposed including review entries using posting lines once', () => {
    const d = generateDraftStatements(greenlineSession(), 'proposed');
    expect(d.adjustmentTotal).toBe(725250);
    expect(d.appliedEntryIds).toHaveLength(4);
    expect(d.netIncomeImpact).toBe(-725250);
    expect(d.reconciliationDifference).toBe(0);
  });
  it('applies $0 approved when no accountant entries are approved', () => {
    expect(generateDraftStatements(greenlineSession(), 'approved').adjustmentTotal).toBe(0);
  });
  it('unadjusted excludes every entry', () => {
    const d = generateDraftStatements(greenlineSession(), 'unadjusted');
    expect(d.adjustmentTotal).toBe(0);
    expect(d.appliedEntryIds).toEqual([]);
    expect(d.income.sections[2]?.subtotal?.amount).toBe(300000);
  });
  it('does not mutate accounting records, approvals, or history when switching scenarios', () => {
    const session = greenlineSession(); const before = structuredClone(session);
    generateDraftStatements(session, 'proposed'); generateDraftStatements(session, 'approved'); generateDraftStatements(session, 'unadjusted');
    expect(session).toEqual(before);
  });
  it('case-insensitively classifies all supplied types and nets contra-assets', () => {
    expect(['Asset', 'Contra Asset', 'Liability', 'Equity', 'Revenue', 'Expense'].map(classifyAccount)).toEqual(['asset', 'contra_asset', 'liability', 'equity', 'revenue', 'expense']);
    expect(classifyAccount(' cOnTrA aSsEt ')).toBe('contra_asset');
    const d = generateDraftStatements(greenlineSession(), 'unadjusted');
    expect(d.balanceSheet.sections.find(s => s.subtotal?.label === 'Total Assets')?.subtotal?.amount).toBe(900000);
  });
  it('reports unknown account IDs/types without guessing classifications', () => {
    const s = greenlineSession(); if (!s.result) throw new Error('fixture');
    Object.assign(s.result.trialBalanceAccounts[0] ?? {}, { accountType: 'Mystery' });
    expect(generateDraftStatements(s, 'unadjusted').errors).toContainEqual({ accountId: 'cash', accountType: 'Mystery', reason: 'Unsupported or missing account classification.' });
  });
  it('skips unbalanced proposed entries but reports affected account details', () => {
    const s = greenlineSession(); const entry = s.result?.proposedJournalEntries[0];
    if (!entry?.lines[0]) throw new Error('fixture'); entry.lines[0].debit = 1801;
    const d = generateDraftStatements(s, 'proposed');
    expect(d.appliedEntryIds).not.toContain('JE0');
    expect(d.adjustmentTotal).toBe(545250);
    expect(d.warnings.some(w => w.includes('unbalanced'))).toBe(true);
  });
  it('excludes rejected entries and uses persisted Approved status only', () => {
    const s = greenlineSession(); const entries = s.result?.proposedJournalEntries;
    if (!entries?.[0] || !entries[1]) throw new Error('fixture');
    entries[0].status = 'Approved'; entries[1].status = 'Rejected';
    expect(generateDraftStatements(s, 'approved').adjustmentTotal).toBe(180000);
    expect(generateDraftStatements(s, 'proposed').adjustmentTotal).toBe(485250);
  });
  it('allows unresolved blockers in hypothetical drafts without final-use permission', () => {
    const d = generateDraftStatements(greenlineSession(true), 'proposed');
    expect(d.errors).toEqual([]); expect(d.appliedEntryIds).toHaveLength(4);
    expect(d.warnings.filter(w => w.includes('approval blocked'))).toHaveLength(2);
    expect(d.canExportForFinalUse).toBe(false);
  });
  it('preserves version-2 cents records without a second dollar conversion', () => {
    expect(generateDraftStatements(greenlineSession(true), 'proposed').adjustmentTotal).toBe(725250);
  });
  it('rejects excessive monetary precision and negative posting lines', () => {
    const s = greenlineSession(); const account = s.result?.trialBalanceAccounts[0];
    if (!account) throw new Error('fixture'); account.unadjustedBalance = 12.345;
    expect(generateDraftStatements(s, 'unadjusted').errors[0]?.accountId).toBe('cash');
  });
  it('rejects negative posting lines from proposed adjustments', () => {
    const s = greenlineSession(); const line = s.result?.proposedJournalEntries[0]?.lines[0];
    if (!line) throw new Error('fixture'); line.debit = -1800;
    const d = generateDraftStatements(s, 'proposed');
    expect(d.appliedEntryIds).not.toContain('JE0');
    expect(d.warnings.some(w => w.includes('Account expense · Type Expense'))).toBe(true);
  });
  it('restricts final-use even in approved view while proposed entries require review', () => {
    const s = greenlineSession(); if (!s.result) throw new Error('fixture');
    s.result.flaggedItems = [];
    const d = generateDraftStatements(s, 'approved');
    expect(d.canExportForFinalUse).toBe(false);
    expect(d.warnings.filter(w => w.includes('accountant review pending'))).toHaveLength(4);
  });
  it('does not invent opening balances or retained earnings', () => {
    const s = greenlineSession(); if (!s.result) throw new Error('fixture');
    s.result.beginningBalances = { accounts: {} };
    s.result.trialBalanceAccounts = s.result.trialBalanceAccounts.filter(a => a.id !== 'equity');
    const d = generateDraftStatements(s, 'unadjusted');
    expect(d.reconciliationDifference).toBe(400000);
    expect(d.balanceSheet.isBalanced).toBe(false);
    expect(d.balanceSheet.sections.find(s => s.title === 'Equity')?.lines.map(l => l.label)).toEqual(['Current-period earnings (not closed to equity)']);
    expect(d.warnings.some(w => w.includes('Opening balances are unavailable'))).toBe(true);
  });
  it('omits incomplete or unlabeled comparative periods instead of inventing zero figures', () => {
    const d = generateDraftStatements(greenlineSession(), 'unadjusted');
    expect(d.income.sections[0]?.lines[0]?.priorYearAmount).toBeUndefined();
    expect(d.income.priorColumnLabel).toBeUndefined();
  });
  it('recalculates from a newly persisted approval state without approving other entries', () => {
    const s = greenlineSession(); const entry = s.result?.proposedJournalEntries[0];
    if (!entry) throw new Error('fixture');
    expect(generateDraftStatements(s, 'approved').adjustmentTotal).toBe(0);
    entry.status = 'Approved';
    expect(generateDraftStatements(s, 'approved').adjustmentTotal).toBe(180000);
    expect(s.result?.proposedJournalEntries.filter(e => e.status === 'Approved')).toHaveLength(1);
  });
});