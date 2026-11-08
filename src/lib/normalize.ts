import type {
  Cents,
  FlaggedItem,
  FlaggedItemStatus,
  JournalEntry,
  JournalEntryLine,
  JournalEntryStatus,
  ProcessingResult,
  TrialBalanceAccount,
} from './types';
import { mapItemStatus } from './flagged-items';
import { dependencyErrors } from './item-resolution';

/**
 * n8n sends every monetary value in USD dollars (e.g. 1800 = $1,800.00).
 * The app stores money as integer cents, so we convert exactly once, here.
 */
export const NORMALIZED_VERSION = 2;

type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, d = ''): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : d;
const num = (v: unknown): number | null => {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = parseFloat(v.replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : null;
  }
  return null;
};
const bool = (v: unknown): boolean =>
  v === true || (typeof v === 'string' && ['true', 'yes', '1'].includes(v.toLowerCase()));

/** Dollars -> integer cents. */
export function dollarsToCentsSafe(v: unknown): Cents {
  const n = num(v);
  return n === null ? 0 : Math.round(n * 100);
}
function optCents(v: unknown): Cents | undefined {
  const n = num(v);
  return n === null ? undefined : Math.round(n * 100);
}
function centsMap(v: unknown): Record<string, Cents> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, Cents> = {};
  for (const [k, val] of Object.entries(v)) {
    const n = num(val);
    if (n !== null) out[k] = Math.round(n * 100);
  }
  return out;
}

function mapEntryStatus(raw: Raw): JournalEntryStatus {
  const s = `${str(raw.status)} ${str(raw.reviewStatus)}`.toLowerCase();
  // Never auto-approve: anything that says approved/posted from n8n stays proposed for review.
  if (s.includes('reject')) return 'Rejected';
  if (s.includes('review') || bool(raw.approvalBlocked)) return 'Needs Review';
  return 'Proposed';
}

function findAccount(
  accounts: TrialBalanceAccount[],
  raw: Raw,
): TrialBalanceAccount | undefined {
  const id = str(raw.accountId);
  const nr = str(raw.accountNumber);
  return (
    (id && accounts.find((a) => a.id === id)) ||
    (nr && accounts.find((a) => a.accountNumber === nr)) ||
    undefined
  );
}

export function normalizeTrialBalance(rawList: unknown[]): TrialBalanceAccount[] {
  return rawList.filter(isObj).map((r, i) => {
    const accountNumber = str(r.accountNumber);
    const debit = num(r.debit), credit = num(r.credit);
    const type = str(r.accountType).trim().toLowerCase().replace(/[ -]+/g, '_');
    const debitNormal = str(r.normalBalance).toLowerCase() === 'debit' || (!r.normalBalance && ['asset', 'expense', 'contra_revenue', 'contra_equity'].includes(type));
    const normalSideBalance = debit !== null && credit !== null ? (debit - credit) * (debitNormal ? 1 : -1) : num(r.unadjustedBalance);
    return {
      ...(r as unknown as TrialBalanceAccount),
      id: str(r.accountId) || str(r.id) || accountNumber || `acct-${i}`,
      accountNumber,
      accountName: str(r.accountName),
      unadjustedBalance: normalSideBalance === null ? Number.NaN : Math.round(normalSideBalance * 100),
      sourceBalancesUnit: 'USD',
    };
  });
}

export function normalizeJournalEntries(
  rawList: unknown[],
  closeSessionId: string,
  accounts: TrialBalanceAccount[],
): JournalEntry[] {
  const now = new Date().toISOString();
  return rawList.filter(isObj).map((r, i) => {
    const id = str(r.id) || str(r.entryId) || str(r.candidateId) || `je-${i + 1}`;
    const lines: JournalEntryLine[] = (Array.isArray(r.lines) ? r.lines : [])
      .filter(isObj)
      .map((l, j) => {
        const acct = findAccount(accounts, l);
        return {
          ...(l as unknown as JournalEntryLine),
          id: str(l.id) || `${id}-l${j + 1}`,
          accountId: str(l.accountId) || acct?.id || str(l.accountNumber),
          accountNumber: str(l.accountNumber) || acct?.accountNumber || '',
          accountName: str(l.accountName) || acct?.accountName || '',
          debit: dollarsToCentsSafe(l.debit),
          credit: dollarsToCentsSafe(l.credit),
        };
      });
    const reasons = Array.isArray(r.approvalBlockReasons)
      ? r.approvalBlockReasons.map((x) => str(x)).filter(Boolean)
      : [];
    return {
      ...(r as unknown as JournalEntry),
      id,
      candidateId: str(r.candidateId) || str(r.entryId) || id,
      dependsOnCandidateIds: Array.isArray(r.dependsOnCandidateIds) ? r.dependsOnCandidateIds.filter((id): id is string => typeof id === 'string') : [],
      closeSessionId,
      entryNumber: str(r.entryNumber) || `AJE-${String(i + 1).padStart(2, '0')}`,
      date: str(r.date),
      description: str(r.description) || str(r.title),
      status: mapEntryStatus(r),
      reviewStatus: str(r.reviewStatus) || undefined,
      approvalBlocked: bool(r.approvalBlocked),
      approvalBlockReasons: reasons,
      aiExplanation: str(r.aiExplanation) || str(r.explanation) || str(r.rationale) || undefined,
      totalDebit: optCents(r.totalDebit),
      totalCredit: optCents(r.totalCredit),
      proposedNetIncomeEffect: optCents(r.netIncomeEffect),
      netIncomeImpact: 0,
      lines,
      createdAt: str(r.createdAt) || now,
      updatedAt: now,
    } as JournalEntry;
  });
}

export function normalizeFlaggedItems(
  rawList: unknown[],
  closeSessionId: string,
): FlaggedItem[] {
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const out: FlaggedItem[] = [];
  rawList.filter(isObj).forEach((r, i) => {
    const id = str(r.itemId) || str(r.id) || `item-${i + 1}`;
    const key = JSON.stringify([closeSessionId, id]);
    if (seen.has(key)) return; // unique (closeSessionId, itemId)
    seen.add(key);
    const amount = num(r.amount);
    const source = r.source ?? r.sourceReference;
    out.push({
      ...(r as unknown as FlaggedItem),
      id,
      itemId: id,
      closeSessionId,
      title: str(r.title) || `Item ${i + 1}`,
      description: str(r.question) || str(r.description),
      question: str(r.question) || undefined,
      amount: amount === null ? null : Math.round(amount * 100),
      reasonFlagged: str(r.reason) || str(r.reasonFlagged),
      sourceReference: isObj(source)
        ? (source as unknown as FlaggedItem['sourceReference'])
        : typeof source === 'string' && source
          ? ({ label: source } as unknown as FlaggedItem['sourceReference'])
          : undefined,
      sourceText: typeof source === 'string' ? source : undefined,
      relatedCandidateId: str(r.relatedCandidateId) || undefined,
      blocksApproval: bool(r.blocksApproval),
      answerOptions: Array.isArray(r.answerOptions) ? (r.answerOptions as FlaggedItem['answerOptions']) : [],
      accountantResponse: typeof r.accountantResponse === 'string' ? r.accountantResponse : null,
      selectedOptionLabel: typeof r.selectedOptionLabel === 'string' ? r.selectedOptionLabel : null,
      status: mapItemStatus(r.status),
      // Webhook data cannot impersonate a local accountant decision.
      statusDecision: undefined,
      resolutionHistory: undefined,
      reopeningReason: undefined,
      dependsOnItemIds: Array.isArray(r.dependsOnItemIds) ? r.dependsOnItemIds.filter((id): id is string => typeof id === 'string') : [],
      dependsOnCandidateIds: Array.isArray(r.dependsOnCandidateIds) ? r.dependsOnCandidateIds.filter((id): id is string => typeof id === 'string') : [],
      notes: str(r.notes),
      linkedJournalEntryIds: Array.isArray(r.linkedJournalEntryIds)
        ? (r.linkedJournalEntryIds as string[])
        : r.relatedCandidateId
          ? [str(r.relatedCandidateId)]
          : [],
      updatedAt: now,
    } as FlaggedItem);
  });
  return out;
}

/** Normalize the raw n8n payload (dollars) into a ProcessingResult (cents). */
export function normalizeProcessingResult(
  obj: Raw,
  closeSessionId: string,
): ProcessingResult {
  const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const accounts = normalizeTrialBalance(arr(obj.trialBalanceAccounts));
  const comp = isObj(obj.comparativeFinancialData) ? obj.comparativeFinancialData : {};
  const begin = isObj(obj.beginningBalances) ? obj.beginningBalances : {};
  const status = str(obj.status);
  return {
    closeSessionId,
    currency: str(obj.currency) || undefined,
    sourceChecks: isObj(obj.sourceChecks) ? obj.sourceChecks as unknown as ProcessingResult['sourceChecks'] : undefined,
    trialBalancePeriodBasis: obj.trialBalancePeriodBasis === 'monthly' || obj.trialBalancePeriodBasis === 'ytd' ? obj.trialBalancePeriodBasis : undefined,
    status: (['success', 'partial', 'failed'].includes(status) ? status : 'partial') as ProcessingResult['status'],
    companyName: str(obj.companyName),
    accountingPeriod: str(obj.accountingPeriod),
    trialBalanceAccounts: accounts,
    proposedJournalEntries: normalizeJournalEntries(arr(obj.proposedJournalEntries), closeSessionId, accounts),
    flaggedItems: normalizeFlaggedItems(arr(obj.flaggedItems), closeSessionId),
    comparativeFinancialData: {
      ...(comp as ProcessingResult['comparativeFinancialData']),
      priorYearMonthly: centsMap(comp.priorYearMonthly),
      priorYearYTD: centsMap(comp.priorYearYTD),
      priorYearBalanceSheet: centsMap(comp.priorYearBalanceSheet),
      priorYearBeginningCash: optCents(comp.priorYearBeginningCash),
    },
    beginningBalances: {
      ...(begin as unknown as ProcessingResult['beginningBalances']),
      accounts: centsMap(begin.accounts) ?? {},
    },
    sourceDocuments: arr(obj.sourceDocuments) as ProcessingResult['sourceDocuments'],
    extractionWarnings: arr(obj.extractionWarnings).map((w) => str(w)),
    processingErrors: arr(obj.processingErrors).map((w) => str(w)),
    receivedAt: new Date().toISOString(),
    rawResponse: obj,
    normalizedVersion: NORMALIZED_VERSION,
    moneyUnit: 'cents',
    reportFormat: isObj(obj.reportFormat) ? obj.reportFormat as ProcessingResult['reportFormat'] : undefined,
    approvalBlockers: arr(obj.approvalBlockers).map(w => str(w)).filter(Boolean),
  };
}

/**
 * Approval is blocked while any open flagged item that blocks approval points at this entry,
 * or while n8n marked the entry blocked and no related blocker has been resolved yet.
 */
export function approvalBlockers(entry: JournalEntry, items: FlaggedItem[], entries: JournalEntry[] = [entry]): string[] {
  const keys = new Set([entry.id, entry.candidateId].filter(Boolean) as string[]);
  const related = items.filter(
    (it) => it.closeSessionId === entry.closeSessionId && it.blocksApproval &&
      ((it.relatedCandidateId && keys.has(it.relatedCandidateId)) ||
        it.linkedJournalEntryIds?.some((id) => keys.has(id))),
  );
  const open = related.filter((it) => it.status !== 'Resolved');
  if (open.length > 0) return open.map((it) => it.title);
  const dependencyIssues = related.flatMap(item => dependencyErrors(item, {
    id: entry.closeSessionId, result: { flaggedItems: items, proposedJournalEntries: entries },
  } as import('./types').CloseSession));
  if (entry.dependsOnCandidateIds?.length) dependencyIssues.push(...dependencyErrors({
    id: `entry-dependencies:${entry.id}`, closeSessionId: entry.closeSessionId,
    dependsOnCandidateIds: entry.dependsOnCandidateIds, linkedJournalEntryIds: [],
    title: entry.description, description: '', amount: null, reasonFlagged: '', answerOptions: [],
    accountantResponse: null, selectedOptionLabel: null, status: 'Open', notes: '', updatedAt: entry.updatedAt,
  } as FlaggedItem, { id: entry.closeSessionId, result: { flaggedItems: items, proposedJournalEntries: entries } } as import('./types').CloseSession));
  if (dependencyIssues.length) return [...new Set(dependencyIssues)];
  if (entry.approvalBlocked && related.length === 0) {
    return entry.approvalBlockReasons?.length ? entry.approvalBlockReasons : ['Blocked by n8n review'];
  }
  return [];
}

const ENTRY_STATUSES: JournalEntryStatus[] = ['Proposed', 'Needs Review', 'Approved', 'Rejected'];
const ITEM_STATUSES: FlaggedItemStatus[] = ['Open', 'Resolved', 'Reopened'];

/**
 * One-time, idempotent repair for results stored before the dollar->cent fix.
 * Those results kept n8n's raw fields verbatim (dollars), so re-mapping them is lossless.
 * Manually added or manually edited entries were already in cents and are kept as-is.
 * Accountant decisions (statuses, answers, notes) are carried over by id, so nothing is duplicated.
 */
export function repairLegacyResult(
  result: ProcessingResult,
  editedEntryIds: Set<string>,
): ProcessingResult | null {
  if (result.normalizedVersion === NORMALIZED_VERSION) return null;
  const raw = (result.rawResponse ?? result) as unknown as Raw;
  const fresh = normalizeProcessingResult(raw, result.closeSessionId);
  const oldEntries = new Map(result.proposedJournalEntries.map((e) => [e.id, e]));
  const freshIds = new Set(fresh.proposedJournalEntries.map((e) => e.id));
  const entries = fresh.proposedJournalEntries.map((e) => {
    const old = oldEntries.get(e.id);
    if (!old) return e;
    if (editedEntryIds.has(e.id)) return { ...old, ...pickMeta(e) };
    const keep = ENTRY_STATUSES.includes(old.status) && old.status !== 'Proposed' ? old.status : e.status;
    return { ...e, status: keep };
  });
  for (const old of result.proposedJournalEntries) {
    if (!freshIds.has(old.id) && old.isManual) entries.push(old);
  }
  const oldItems = new Map(result.flaggedItems.map((i) => [str((i as unknown as Raw).itemId) || i.id, i]));
  const items = fresh.flaggedItems.map((it) => {
    const old = oldItems.get(it.id);
    if (!old) return it;
    return {
      ...it,
      status: ITEM_STATUSES.includes(old.status) ? old.status : it.status,
      accountantResponse: old.accountantResponse ?? it.accountantResponse,
      selectedOptionLabel: old.selectedOptionLabel ?? it.selectedOptionLabel,
      notes: old.notes || it.notes,
      statusDecision: old.statusDecision,
      resolutionHistory: old.resolutionHistory,
      reopeningReason: old.reopeningReason,
    };
  });
  return { ...fresh, receivedAt: result.receivedAt, proposedJournalEntries: entries, flaggedItems: items };
}

function pickMeta(e: JournalEntry): Partial<JournalEntry> {
  return {
    candidateId: e.candidateId,
    reviewStatus: e.reviewStatus,
    approvalBlocked: e.approvalBlocked,
    approvalBlockReasons: e.approvalBlockReasons,
  };
}
