import type {
  AccountType,
  Cents,
  JournalEntry,
  NormalBalance,
  TrialBalanceAccount,
} from './types';

/**
 * Deterministic accounting calculation engine.
 * No AI is used for arithmetic - only verified trial balance + approved entries.
 */

/** Returns the normal balance (debit/credit) for an account type. */
export function normalBalanceForType(type: AccountType): NormalBalance {
  switch (type) {
    case 'asset':
    case 'expense':
    case 'contra_revenue':
    case 'contra_equity':
      return 'debit';
    case 'liability':
    case 'equity':
    case 'revenue':
    case 'contra_asset':
      return 'credit';
  }
}

/**
 * Convert an account balance stored as "positive = normal balance side" into
 * a signed value where debit-positive / credit-negative.
 *
 * Trial balance accounts store unadjustedBalance as a positive number on the
 * account's normal side. We convert to signed for arithmetic.
 */
export function signedBalance(
  account: TrialBalanceAccount,
  unadjusted: Cents,
  approvedAdjustment: Cents,
): Cents {
  const total = unadjusted + approvedAdjustment;
  // Debit-normal accounts: positive is a debit balance (asset/expense).
  // Credit-normal accounts: positive is a credit balance (liab/equity/rev).
  // We return debit-positive signed values for statement building.
  if (account.normalBalance === 'debit') {
    return total;
  }
  return -total;
}

/**
 * Compute the net adjustment (in cents, on the normal-balance side) for a
 * given account from approved journal entries only.
 *
 * For a debit-normal account, debits increase the balance, credits decrease.
 * For a credit-normal account, credits increase the balance, debits decrease.
 */
export function approvedAdjustmentForAccount(
  accountId: string,
  entries: JournalEntry[],
): Cents {
  let adjustment = 0;
  for (const entry of entries) {
    if (entry.status !== 'Approved') continue;
    for (const line of entry.lines) {
      if (line.accountId !== accountId) continue;
      adjustment += line.debit;
      adjustment -= line.credit;
    }
  }
  return adjustment;
}

/** Map of accountId -> signed adjusted balance (debit-positive). */
export function computeAdjustedBalances(
  accounts: TrialBalanceAccount[],
  entries: JournalEntry[],
): Map<string, Cents> {
  const map = new Map<string, Cents>();
  for (const account of accounts) {
    const adj = approvedAdjustmentForAccount(account.id, entries);
    map.set(account.id, signedBalance(account, account.unadjustedBalance, adj));
  }
  return map;
}

/** Get the signed unadjusted balance (debit-positive) for an account. */
export function unadjustedSignedBalance(
  account: TrialBalanceAccount,
): Cents {
  return signedBalance(account, account.unadjustedBalance, 0);
}

/** Sum of debits for an entry. */
export function entryDebitTotal(entry: JournalEntry): Cents {
  return entry.lines.reduce((sum, l) => sum + Math.max(0, l.debit), 0);
}

/** Sum of credits for an entry. */
export function entryCreditTotal(entry: JournalEntry): Cents {
  return entry.lines.reduce((sum, l) => sum + Math.max(0, l.credit), 0);
}

/** True if debits equal credits. */
export function isEntryBalanced(entry: JournalEntry): boolean {
  return entryDebitTotal(entry) === entryCreditTotal(entry);
}

/**
 * Calculate net income impact of an entry in cents (positive = increases NI).
 *
 * For income-statement accounts:
 *  - Revenue (credit-normal): credit increases NI.
 *  - Expense (debit-normal): debit decreases NI.
 *  - Contra-revenue (debit-normal): debit decreases NI.
 *
 * Net income impact = (revenue credits - revenue debits) - (expense debits - expense credits)
 * Simplified: credits to revenue/contra-equity-net-income increase; debits to expenses decrease.
 */
export function computeNetIncomeImpact(
  entry: JournalEntry,
  accounts: TrialBalanceAccount[],
): Cents {
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  let impact = 0;
  for (const line of entry.lines) {
    const account = accountMap.get(line.accountId);
    if (!account) continue;
    if (account.accountType === 'revenue') {
      impact += line.credit - line.debit;
    } else if (account.accountType === 'contra_revenue') {
      impact -= line.debit - line.credit;
    } else if (account.accountType === 'expense') {
      impact -= line.debit - line.credit;
    }
    // Asset/liability/equity lines do not affect net income directly.
  }
  return impact;
}

/** Accounts grouped by type. */
export function groupAccountsByType(
  accounts: TrialBalanceAccount[],
): Record<AccountType, TrialBalanceAccount[]> {
  const groups: Record<AccountType, TrialBalanceAccount[]> = {
    asset: [],
    liability: [],
    equity: [],
    revenue: [],
    expense: [],
    contra_revenue: [],
    contra_asset: [],
    contra_equity: [],
  };
  for (const a of accounts) {
    groups[a.accountType].push(a);
  }
  // Sort each group by account number.
  (Object.keys(groups) as AccountType[]).forEach((k) => {
    groups[k].sort((a, b) =>
      a.accountNumber.localeCompare(b.accountNumber, undefined, {
        numeric: true,
      }),
    );
  });
  return groups;
}

/** Recompute netIncomeImpact for every entry against the current accounts. */
export function recomputeEntryImpacts(
  entries: JournalEntry[],
  accounts: TrialBalanceAccount[],
): JournalEntry[] {
  return entries.map((e) => ({
    ...e,
    netIncomeImpact: computeNetIncomeImpact(e, accounts),
  }));
}

/** Sort accounts by account number (numeric-aware). */
export function sortAccountsByNumber(
  accounts: TrialBalanceAccount[],
): TrialBalanceAccount[] {
  return [...accounts].sort((a, b) =>
    a.accountNumber.localeCompare(b.accountNumber, undefined, {
      numeric: true,
    }),
  );
}
