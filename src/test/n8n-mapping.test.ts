import { describe, expect, it } from 'vitest';
import { normalizeProcessingResult, approvalBlockers, repairLegacyResult } from '@/lib/normalize';
import { entryDebitTotal, isEntryBalanced } from '@/lib/accounting';
import type { ProcessingResult } from '@/lib/types';

const je = (id: string, amt: number, extra: Record<string, unknown> = {}) => ({
  candidateId: id, description: id, status: 'proposed', reviewStatus: 'pending_review',
  totalDebit: amt, totalCredit: amt, netIncomeEffect: -amt,
  lines: [
    { accountNumber: '6000', accountName: 'Expense', debit: amt, credit: 0 },
    { accountNumber: '2000', accountName: 'Liability', debit: 0, credit: amt },
  ],
  ...extra,
});
const payload = {
  closeSessionId: 'sep-2026', status: 'success', trialBalanceAccounts: [],
  proposedJournalEntries: [
    je('insurance', 1800), je('depreciation', 2400),
    je('wages', 2775, { approvalBlocked: true, approvalBlockReasons: ['Confirm hours'] }),
    je('payroll-tax', 277.5, { approvalBlocked: true, approvalBlockReasons: ['Confirm rate'] }),
  ],
  flaggedItems: [
    ...Array.from({ length: 7 }, (_, i) => ({ itemId: `F${i}`, title: `Item ${i}`, reason: 'r', question: 'q', status: 'open', amount: 100 })),
    { itemId: 'P1', title: 'Payroll hours', status: 'open', blocksApproval: true, relatedCandidateId: 'wages' },
    { itemId: 'P2', title: 'Payroll tax rate', status: 'open', blocksApproval: true, relatedCandidateId: 'payroll-tax' },
    { itemId: 'P2', title: 'duplicate retry', status: 'open' },
  ],
};

describe('n8n mapping', () => {
  const r = normalizeProcessingResult(payload, 'sep-2026');
  it('keeps dollar amounts as dollars (stored as cents)', () => {
    expect(r.proposedJournalEntries.map(entryDebitTotal)).toEqual([180000, 240000, 277500, 27750]);
    expect(r.proposedJournalEntries.reduce((s, e) => s + entryDebitTotal(e), 0)).toBe(725250);
  });
  it('maps 9 open items without duplicates, linked to the session', () => {
    expect(r.flaggedItems).toHaveLength(9);
    expect(r.flaggedItems.every((i) => i.status === 'Open' && i.closeSessionId === 'sep-2026')).toBe(true);
  });
  it('has 2 approval blockers, 0 approved, 0 unbalanced', () => {
    const blocked = r.proposedJournalEntries.filter((e) => approvalBlockers(e, r.flaggedItems).length > 0);
    expect(blocked.map((e) => e.candidateId)).toEqual(['wages', 'payroll-tax']);
    expect(r.proposedJournalEntries.filter((e) => e.status === 'Approved')).toHaveLength(0);
    expect(r.proposedJournalEntries.filter((e) => !isEntryBalanced(e))).toHaveLength(0);
  });
  it('unblocks once the related payroll item is resolved', () => {
    const items = r.flaggedItems.map((i) => (i.id === 'P1' ? { ...i, status: 'Resolved' as const } : i));
    expect(approvalBlockers(r.proposedJournalEntries[2]!, items)).toEqual([]);
  });
  it('repairs a legacy record once and is idempotent', () => {
    const legacy = { ...(payload as unknown as ProcessingResult) };
    const fixed = repairLegacyResult(legacy, new Set())!;
    expect(entryDebitTotal(fixed.proposedJournalEntries[0]!)).toBe(180000);
    expect(fixed.flaggedItems).toHaveLength(9);
    expect(repairLegacyResult(fixed, new Set())).toBeNull();
  });
});
