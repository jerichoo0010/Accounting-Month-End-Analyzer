import { describe, expect, it } from 'vitest';
import { mapItemStatus, preserveFlaggedItemDecisions, repairFlaggedItemStatuses, uniqueFlaggedItems } from '@/lib/flagged-items';
import { approvalBlockers, normalizeProcessingResult } from '@/lib/normalize';
import type { CloseSession } from '@/lib/types';

const sessionId = 'c71f137f-0d84-4997-a95b-74793df07d2d';
const raw = {
  closeSessionId: sessionId, status: 'success', trialBalanceAccounts: [],
  proposedJournalEntries: ['wages', 'payroll-tax'].map((id) => ({
    candidateId: id, approvalBlocked: true,
    lines: [{ debit: 2775, credit: 0 }, { debit: 0, credit: 2775 }],
  })),
  flaggedItems: Array.from({ length: 9 }, (_, i) => ({
    itemId: `F${i}`, title: `Item ${i}`, reason: 'Confirm payroll', question: 'Confirm hours?',
    amount: 100, source: { kind: 'workbook', cellRange: 'B2' }, status: 'Unresolved',
    relatedCandidateId: i === 0 ? 'wages' : i === 1 ? 'payroll-tax' : undefined,
    blocksApproval: i < 2,
  })),
};
function legacySession(): CloseSession {
  const result = normalizeProcessingResult(raw, sessionId);
  return {
    id: sessionId, companyName: 'Test', accountingPeriod: 'September 2026',
    createdAt: '2026-09-30', updatedAt: '2026-09-30', status: 'Awaiting Review',
    documentIds: [], editHistory: [],
    result: { ...result, flaggedItems: result.flaggedItems.map((item) => ({ ...item, status: 'Resolved' })) },
  };
}

describe('explicit Open Items mapping and safe repair', () => {
  it.each([
    ['Unresolved', 'Open'], ['Open', 'Open'], ['Reopened', 'Reopened'], ['Resolved', 'Resolved'],
    ['unknown', 'Open'], [undefined, 'Open'], ['closed', 'Open'], [' unresolved ', 'Open'],
  ])('maps %s to %s', (input, expected) => expect(mapItemStatus(input)).toBe(expected));

  it('preserves the nine item identifiers and incoming accounting/source fields', () => {
    const result = normalizeProcessingResult(raw, sessionId);
    expect(result.flaggedItems).toHaveLength(9);
    expect(result.flaggedItems[0]).toMatchObject({
      itemId: 'F0', title: 'Item 0', reason: 'Confirm payroll', reasonFlagged: 'Confirm payroll',
      question: 'Confirm hours?', amount: 10000, source: raw.flaggedItems[0]?.source,
      relatedCandidateId: 'wages', blocksApproval: true, status: 'Open',
    });
  });

  it('repairs the specified session to 9 open, 0 resolved, 9 total and two active blockers', () => {
    const session = legacySession();
    const fixed = repairFlaggedItemStatuses(session);
    expect(fixed.result?.flaggedItems.filter((i) => i.status !== 'Resolved')).toHaveLength(9);
    expect(fixed.result?.flaggedItems.filter((i) => i.status === 'Resolved')).toHaveLength(0);
    expect(fixed.result?.flaggedItems).toHaveLength(9);
    const result = fixed.result;
    if (!result) throw new Error('Expected repaired result');
    expect(result.proposedJournalEntries.map((e) => approvalBlockers(e, result.flaggedItems))).toEqual([['Item 0'], ['Item 1']]);
    expect(result.proposedJournalEntries).toBe(session.result?.proposedJournalEntries);
    expect(result.trialBalanceAccounts).toBe(session.result?.trialBalanceAccounts);
    expect(fixed.status).toBe(session.status);
    expect(repairFlaggedItemStatuses(fixed)).toBe(fixed);
  });

  it('retains genuine audited resolutions, responses and full audit history', () => {
    const session = legacySession();
    const decision = { id: 'audit', action: 'Update Flagged Item', target: 'F0',
      details: 'Flagged item marked Resolved', timestamp: '2026-10-01', user: 'Accountant' };
    session.editHistory = [decision];
    const item = session.result?.flaggedItems[0];
    if (!item) throw new Error('Expected item');
    item.accountantResponse = 'Hours verified';
    const fixed = repairFlaggedItemStatuses(session);
    expect(fixed.result?.flaggedItems[0]?.status).toBe('Resolved');
    expect(fixed.result?.flaggedItems[0]?.accountantResponse).toBe('Hours verified');
    expect(fixed.editHistory).toContain(decision);
  });

  it('retains explicit decisions on retries, including reopened status', () => {
    const session = legacySession();
    const item = session.result?.flaggedItems[0];
    if (!item) throw new Error('Expected item');
    item.statusDecision = { status: 'Reopened', timestamp: '2026-10-01', user: 'Accountant' };
    item.accountantResponse = 'Please check again';
    const merged = preserveFlaggedItemDecisions(normalizeProcessingResult(raw, sessionId).flaggedItems, session);
    expect(merged[0]?.status).toBe('Reopened');
    expect(merged[0]?.accountantResponse).toBe('Please check again');
    expect(merged[0]?.statusDecision).toEqual(item.statusDecision);
  });

  it('deduplicates by session/item pair, not by item ID alone', () => {
    const result = normalizeProcessingResult(raw, sessionId);
    const item = result.flaggedItems[0];
    if (!item) throw new Error('Expected item');
    expect(uniqueFlaggedItems([item, item, { ...item, closeSessionId: 'other-session' }])).toHaveLength(2);
    const session = legacySession();
    session.result?.flaggedItems.push({ ...item, statusDecision: { status: 'Resolved', timestamp: '2026-10-01', user: 'Accountant' } });
    const fixed = repairFlaggedItemStatuses(session);
    expect(fixed.result?.flaggedItems).toHaveLength(9);
    expect(fixed.result?.flaggedItems[0]?.status).toBe('Resolved');
  });

  it('only explicitly resolved blockers allow the separate approval revalidation', () => {
    const result = normalizeProcessingResult(raw, sessionId);
    const entry = result.proposedJournalEntries[0];
    if (!entry) throw new Error('Expected entry');
    expect(approvalBlockers(entry, result.flaggedItems)).toEqual(['Item 0']);
    const items = result.flaggedItems.map((item) => item.itemId === 'F0' ? { ...item, status: 'Resolved' as const } : item);
    expect(approvalBlockers(entry, items)).toEqual([]);
    expect(entry.status).toBe('Needs Review');
  });
});