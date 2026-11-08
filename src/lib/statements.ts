import type {
  Cents,
  CloseSession,
  FinancialStatement,
  FinancialStatementLine,
  FinancialStatementSection,
  FinancialStatementType,
  JournalEntry,
  TrialBalanceAccount,
} from './types';
import {
  computeAdjustedBalances,
  groupAccountsByType,
  unadjustedSignedBalance,
} from './accounting';
import { sumCents } from './money';

/**
 * Financial statement builders.
 *
 * Convention: signed balances are debit-positive / credit-negative.
 *  - Assets are positive.
 *  - Liabilities & equity are negative (we display their absolute values).
 *  - Revenue is negative (credit balance) -> display absolute value.
 *  - Expenses are positive (debit balance) -> display as-is.
 */

function line(
  label: string,
  amount: Cents,
  opts: Partial<FinancialStatementLine> = {},
): FinancialStatementLine {
  return { label, amount, ...opts };
}

function pctOf(amount: Cents, revenue: Cents): number | undefined {
  if (revenue === 0) return undefined;
  return amount / revenue;
}

/** Build the monthly income statement from adjusted balances. */
export function buildMonthlyIncomeStatement(
  session: CloseSession,
  accounts: TrialBalanceAccount[],
  entries: JournalEntry[],
): FinancialStatement {
  const balances = computeAdjustedBalances(accounts, entries);
  const groups = groupAccountsByType(accounts);
  const comp = session.result?.comparativeFinancialData ?? {};
  const warnings: string[] = [];

  const revenueLines: FinancialStatementLine[] = [];
  let totalRevenue = 0;
  let totalPriorRevenue = 0;
  for (const a of groups.revenue) {
    const bal = balances.get(a.id) ?? 0;
    // Revenue has a credit-normal balance -> signed value is negative.
    const display = -bal;
    const prior = comp.priorYearMonthly?.[a.id];
    revenueLines.push(
      line(a.accountName, display, {
        indent: 1,
        priorYearAmount: prior,
        percentOfRevenue: undefined,
      }),
    );
    totalRevenue += display;
    if (typeof prior === 'number') totalPriorRevenue += prior;
  }
  for (const a of groups.contra_revenue) {
    const bal = balances.get(a.id) ?? 0;
    // Contra-revenue is debit-normal -> positive signed; reduces revenue.
    const display = bal;
    const prior = comp.priorYearMonthly?.[a.id];
    revenueLines.push(
      line(a.accountName, -display, {
        indent: 1,
        priorYearAmount: prior !== undefined ? -prior : undefined,
      }),
    );
    totalRevenue -= display;
    if (typeof prior === 'number') totalPriorRevenue -= prior;
  }

  // Update revenue line percent-of-revenue.
  for (const l of revenueLines) {
    l.percentOfRevenue = pctOf(l.amount, totalRevenue);
    if (l.priorYearAmount !== undefined) {
      // keep prior pct uncomputed for now
    }
  }

  const expenseLines: FinancialStatementLine[] = [];
  let totalOperating = 0;
  let totalPriorOperating = 0;
  // Operating expense accounts (use subgroup to classify if available).
  const operatingAccounts = groups.expense.filter(
    (a) => a.subgroup !== 'other_expense',
  );
  for (const a of operatingAccounts) {
    const bal = balances.get(a.id) ?? 0;
    const display = bal;
    const prior = comp.priorYearMonthly?.[a.id];
    expenseLines.push(
      line(a.accountName, display, {
        indent: 1,
        priorYearAmount: prior,
        percentOfRevenue: pctOf(display, totalRevenue),
      }),
    );
    totalOperating += display;
    if (typeof prior === 'number') totalPriorOperating += prior;
  }

  const otherExpenseLines: FinancialStatementLine[] = [];
  let totalOther = 0;
  let totalPriorOther = 0;
  const otherAccounts = groups.expense.filter(
    (a) => a.subgroup === 'other_expense',
  );
  for (const a of otherAccounts) {
    const bal = balances.get(a.id) ?? 0;
    const display = bal;
    const prior = comp.priorYearMonthly?.[a.id];
    otherExpenseLines.push(
      line(a.accountName, display, {
        indent: 1,
        priorYearAmount: prior,
        percentOfRevenue: pctOf(display, totalRevenue),
      }),
    );
    totalOther += display;
    if (typeof prior === 'number') totalPriorOther += prior;
  }

  const netOperating = totalRevenue - totalOperating;
  const netIncome = netOperating - totalOther;
  const priorNetIncome =
    totalPriorRevenue - totalPriorOperating - totalPriorOther || undefined;

  if (totalRevenue === 0) {
    warnings.push('No revenue accounts were found in the trial balance.');
  }
  if (comp.warnings?.length) {
    warnings.push(...comp.warnings);
  }
  if (!comp.priorYearMonthly) {
    warnings.push('Prior-year monthly comparatives are not available.');
  }

  const sections: FinancialStatementSection[] = [];
  sections.push({
    title: 'Revenue',
    lines: revenueLines,
    subtotal: line('Total Revenue', totalRevenue, {
      isSubtotal: true,
      priorYearAmount: totalPriorRevenue || undefined,
      percentOfRevenue: 1,
    }),
  });
  sections.push({
    title: 'Operating Expenses',
    lines: expenseLines,
    subtotal: line('Total Operating Expenses', totalOperating, {
      isSubtotal: true,
      priorYearAmount: totalPriorOperating || undefined,
      percentOfRevenue: pctOf(totalOperating, totalRevenue),
    }),
  });
  sections.push({
    title: 'Other Expenses',
    lines: otherExpenseLines,
    subtotal: line('Total Other Expenses', totalOther, {
      isSubtotal: true,
      priorYearAmount: totalPriorOther || undefined,
      percentOfRevenue: pctOf(totalOther, totalRevenue),
    }),
  });

  return {
    id: `${session.id}-monthly-income`,
    closeSessionId: session.id,
    type: 'monthly_income',
    periodLabel: `${session.accountingPeriod} (Monthly)`,
    generatedAt: new Date().toISOString(),
    sections,
    isBalanced: true,
    warnings,
    isDraft: true,
  };
}

/** Build YTD income statement by combining beginning balances + September activity. */
export function buildYtdIncomeStatement(
  session: CloseSession,
  accounts: TrialBalanceAccount[],
  entries: JournalEntry[],
): FinancialStatement {
  const monthly = buildMonthlyIncomeStatement(session, accounts, entries);
  const beginning = session.result?.beginningBalances?.accounts ?? {};
  const comp = session.result?.comparativeFinancialData ?? {};
  const warnings = [...monthly.warnings];

  // YTD = beginning (Jan-Aug) + monthly (Sep).
  // For income statement accounts, beginning balances represent prior months' activity.
  const sections = monthly.sections.map((section) => {
    const newLines = section.lines.map((l, idx) => {
      // We need the account id to look up beginning balance; reconstruct by index match.
      // Match by label to account name is fragile; instead we rely on ordering preserved.
      return l;
    });
    return { ...section, lines: newLines };
  });

  // We need a more robust approach: iterate accounts and add beginning balances.
  const groups = groupAccountsByType(accounts);
  const balances = computeAdjustedBalances(accounts, entries);

  const buildSection = (
    title: string,
    acctList: TrialBalanceAccount[],
    subtract = false,
  ): FinancialStatementSection => {
    const lines: FinancialStatementLine[] = [];
    let total = 0;
    let priorTotal = 0;
    let hasPrior = false;
    let hasBeginning = false;
    for (const a of acctList) {
      const monthlyBal = balances.get(a.id) ?? 0;
      const beginAmt = beginning[a.id] ?? 0;
      if (beginAmt !== 0) hasBeginning = true;
      let monthlyDisplay: Cents;
      let beginDisplay: Cents;
      if (a.accountType === 'revenue') {
        monthlyDisplay = -monthlyBal;
        beginDisplay = beginAmt;
      } else if (a.accountType === 'contra_revenue') {
        monthlyDisplay = monthlyBal;
        beginDisplay = beginAmt;
      } else {
        monthlyDisplay = monthlyBal;
        beginDisplay = beginAmt;
      }
      const ytd = subtract
        ? beginDisplay - monthlyDisplay
        : beginDisplay + monthlyDisplay;
      const prior = comp.priorYearYTD?.[a.id];
      if (typeof prior === 'number') {
        priorTotal += subtract ? -prior : prior;
        hasPrior = true;
      }
      lines.push(
        line(a.accountName, subtract ? -ytd : ytd, {
          indent: 1,
          priorYearAmount: typeof prior === 'number' ? (subtract ? -prior : prior) : undefined,
        }),
      );
      total += subtract ? -ytd : ytd;
    }
    return {
      title,
      lines,
      subtotal: line(`Total ${title}`, total, {
        isSubtotal: true,
        priorYearAmount: hasPrior ? priorTotal : undefined,
      }),
    };
  };

  // Revenue: beginning (Jan-Aug revenue) + September revenue.
  const revenueSection = buildSection(
    'Revenue',
    [...groups.revenue, ...groups.contra_revenue],
    false,
  );
  const operatingAccounts = groups.expense.filter(
    (a) => a.subgroup !== 'other_expense',
  );
  const otherAccounts = groups.expense.filter(
    (a) => a.subgroup === 'other_expense',
  );
  const operatingSection = buildSection(
    'Operating Expenses',
    operatingAccounts,
    true,
  );
  const otherSection = buildSection('Other Expenses', otherAccounts, true);

  const totalRev = revenueSection.subtotal?.amount ?? 0;
  const totalOp = operatingSection.subtotal?.amount ?? 0;
  const totalOther = otherSection.subtotal?.amount ?? 0;
  const netIncome = totalRev + totalOp + totalOther;

  if (Object.keys(beginning).length === 0) {
    warnings.push(
      'No beginning balances were provided; YTD figures equal September-only activity.',
    );
  }

  return {
    id: `${session.id}-ytd-income`,
    closeSessionId: session.id,
    type: 'ytd_income',
    periodLabel: `YTD through ${session.accountingPeriod}`,
    generatedAt: new Date().toISOString(),
    sections: [revenueSection, operatingSection, otherSection],
    isBalanced: true,
    warnings,
    isDraft: true,
  };
}

/** Build the balance sheet. */
export function buildBalanceSheet(
  session: CloseSession,
  accounts: TrialBalanceAccount[],
  entries: JournalEntry[],
): FinancialStatement {
  const balances = computeAdjustedBalances(accounts, entries);
  const groups = groupAccountsByType(accounts);
  const comp = session.result?.comparativeFinancialData ?? {};
  const warnings: string[] = [];

  const currentAssetAccounts = groups.asset.filter(
    (a) => a.subgroup !== 'fixed_asset',
  );
  const fixedAssetAccounts = groups.asset.filter(
    (a) => a.subgroup === 'fixed_asset',
  );
  const contraAssetAccounts = groups.contra_asset;
  const currentLiabAccounts = groups.liability.filter(
    (a) => a.subgroup !== 'long_term_liability',
  );
  const longTermLiabAccounts = groups.liability.filter(
    (a) => a.subgroup === 'long_term_liability',
  );
  const equityAccounts = [...groups.equity, ...groups.contra_equity];

  const buildAssetSection = (
    title: string,
    acctList: TrialBalanceAccount[],
    isContra = false,
  ): FinancialStatementSection => {
    const lines: FinancialStatementLine[] = [];
    let total = 0;
    let priorTotal = 0;
    let hasPrior = false;
    for (const a of acctList) {
      const bal = balances.get(a.id) ?? 0;
      const display = isContra ? -bal : bal;
      const prior = comp.priorYearBalanceSheet?.[a.id];
      if (typeof prior === 'number') {
        priorTotal += isContra ? -prior : prior;
        hasPrior = true;
      }
      lines.push(
        line(a.accountName, display, {
          indent: 1,
          priorYearAmount:
            typeof prior === 'number' ? (isContra ? -prior : prior) : undefined,
        }),
      );
      total += display;
    }
    return {
      title,
      lines,
      subtotal: line(`Total ${title}`, total, {
        isSubtotal: true,
        priorYearAmount: hasPrior ? priorTotal : undefined,
      }),
    };
  };

  const currentAssets = buildAssetSection('Current Assets', currentAssetAccounts);
  const fixedAssets = buildAssetSection('Fixed Assets', fixedAssetAccounts);
  const contraAssets = buildAssetSection(
    'Less: Accumulated Depreciation',
    contraAssetAccounts,
    true,
  );

  // Apply contra-assets to fixed assets.
  const totalFixed =
    (fixedAssets.subtotal?.amount ?? 0) - (contraAssets.subtotal?.amount ?? 0);
  const totalFixedPrior =
    (fixedAssets.subtotal?.priorYearAmount ?? 0) -
    (contraAssets.subtotal?.priorYearAmount ?? 0);

  const totalAssets =
    (currentAssets.subtotal?.amount ?? 0) + totalFixed;
  const totalAssetsPrior =
    (currentAssets.subtotal?.priorYearAmount ?? 0) + totalFixedPrior;

  const currentLiab = buildAssetSection(
    'Current Liabilities',
    currentLiabAccounts,
  );
  const longTermLiab = buildAssetSection(
    'Long-Term Liabilities',
    longTermLiabAccounts,
  );
  const equity = buildAssetSection('Equity', equityAccounts);

  // Include current-period net income in equity (from approved entries + September NI).
  const balances2 = balances;
  let netIncome = 0;
  for (const a of groups.revenue) {
    netIncome += -(balances2.get(a.id) ?? 0);
  }
  for (const a of groups.contra_revenue) {
    netIncome += -(balances2.get(a.id) ?? 0);
  }
  for (const a of groups.expense) {
    netIncome += -(balances2.get(a.id) ?? 0);
  }

  // Only add net income to equity if there isn't already a retained earnings / net income account.
  const hasRetainedEarnings = groups.equity.some(
    (a) =>
      /retained|net income|current year/i.test(a.accountName) ||
      a.accountType === 'equity',
  );
  // We add a "Net Income (current period)" line to equity section.
  if (netIncome !== 0) {
    equity.lines.push(
      line('Net Income (current period)', netIncome, { indent: 1 }),
    );
    equity.subtotal = line(
      'Total Equity',
      (equity.subtotal?.amount ?? 0) + netIncome,
      {
        isSubtotal: true,
        priorYearAmount: equity.subtotal?.priorYearAmount,
      },
    );
  }

  const totalLiabilities =
    (currentLiab.subtotal?.amount ?? 0) + (longTermLiab.subtotal?.amount ?? 0);
  const totalLiabAndEquity =
    totalLiabilities + (equity.subtotal?.amount ?? 0);

  const isBalanced = Math.abs(totalAssets - totalLiabAndEquity) < 1;
  if (!isBalanced) {
    warnings.push(
      `Balance sheet does not balance: Total Assets differ from Total Liabilities + Equity.`,
    );
  }
  if (!comp.priorYearBalanceSheet) {
    warnings.push('Prior-year balance sheet comparatives are not available.');
  }

  const sections: FinancialStatementSection[] = [
    currentAssets,
    fixedAssets,
    contraAssets,
    {
      title: 'Total Assets',
      lines: [],
      subtotal: line('Total Assets', totalAssets, {
        isTotal: true,
        priorYearAmount: totalAssetsPrior || undefined,
      }),
    },
    currentLiab,
    longTermLiab,
    equity,
    {
      title: 'Total Liabilities and Equity',
      lines: [],
      subtotal: line('Total Liabilities and Equity', totalLiabAndEquity, {
        isTotal: true,
        priorYearAmount: undefined,
      }),
    },
  ];

  return {
    id: `${session.id}-balance-sheet`,
    closeSessionId: session.id,
    type: 'balance_sheet',
    periodLabel: `Balance Sheet as of ${session.accountingPeriod}`,
    generatedAt: new Date().toISOString(),
    sections,
    isBalanced,
    warnings,
    isDraft: true,
  };
}

/** Build the indirect cash flow statement. */
export function buildCashFlowStatement(
  session: CloseSession,
  accounts: TrialBalanceAccount[],
  entries: JournalEntry[],
): FinancialStatement {
  const balances = computeAdjustedBalances(accounts, entries);
  const groups = groupAccountsByType(accounts);
  const beginning = session.result?.beginningBalances?.accounts ?? {};
  const warnings: string[] = [];

  // Find cash account(s).
  const cashAccounts = groups.asset.filter((a) =>
    /cash|checking|savings/i.test(a.accountName),
  );
  if (cashAccounts.length === 0) {
    warnings.push('No cash account was identified in the trial balance.');
  }

  // Beginning cash from beginning balances, else 0.
  let beginningCash = 0;
  for (const a of cashAccounts) {
    beginningCash += beginning[a.id] ?? 0;
  }
  if (beginningCash === 0 && Object.keys(beginning).length === 0) {
    warnings.push(
      'Beginning balances are unavailable; cash flow reconciliation is incomplete.',
    );
  }

  // Ending cash from adjusted balances.
  let endingCash = 0;
  for (const a of cashAccounts) {
    endingCash += balances.get(a.id) ?? 0;
  }

  // Operating activities: net income + changes in working capital (simplified indirect method).
  // Net income (current period).
  let netIncome = 0;
  for (const a of groups.revenue) netIncome += -(balances.get(a.id) ?? 0);
  for (const a of groups.contra_revenue) netIncome += -(balances.get(a.id) ?? 0);
  for (const a of groups.expense) netIncome += -(balances.get(a.id) ?? 0);

  const operatingLines: FinancialStatementLine[] = [
    line('Net Income', netIncome, { indent: 1 }),
  ];

  // Changes in current assets (excluding cash) and current liabilities.
  const currentAssetChanges: FinancialStatementLine[] = [];
  let totalOperating = netIncome;
  let operatingComplete = true;

  const nonCashCurrentAssets = groups.asset.filter(
    (a) =>
      !/cash|checking|savings/i.test(a.accountName) &&
      a.subgroup !== 'fixed_asset',
  );
  for (const a of nonCashCurrentAssets) {
    const begin = beginning[a.id] ?? 0;
    const end = balances.get(a.id) ?? 0;
    if (begin === 0 && Object.keys(beginning).length === 0) {
      operatingComplete = false;
      currentAssetChanges.push(
        line(`Change in ${a.accountName}`, 0, {
          indent: 2,
          unavailable: true,
        }),
      );
      continue;
    }
    const change = end - begin; // asset increase = cash decrease
    currentAssetChanges.push(
      line(`Change in ${a.accountName}`, -change, { indent: 2 }),
    );
    totalOperating += -change;
  }

  const currentLiabAccounts = groups.liability.filter(
    (a) => a.subgroup !== 'long_term_liability',
  );
  for (const a of currentLiabAccounts) {
    const begin = beginning[a.id] ?? 0;
    const end = -(balances.get(a.id) ?? 0); // credit-normal -> signed negative
    const beginDisplay = begin;
    if (begin === 0 && Object.keys(beginning).length === 0) {
      operatingComplete = false;
      currentAssetChanges.push(
        line(`Change in ${a.accountName}`, 0, {
          indent: 2,
          unavailable: true,
        }),
      );
      continue;
    }
    const change = end - beginDisplay; // liability increase = cash increase
    currentAssetChanges.push(
      line(`Change in ${a.accountName}`, change, { indent: 2 }),
    );
    totalOperating += change;
  }

  operatingLines.push(...currentAssetChanges);

  // Investing activities: changes in fixed assets.
  const investingLines: FinancialStatementLine[] = [];
  let totalInvesting = 0;
  const fixedAccounts = groups.asset.filter(
    (a) => a.subgroup === 'fixed_asset',
  );
  for (const a of fixedAccounts) {
    const begin = beginning[a.id] ?? 0;
    const end = balances.get(a.id) ?? 0;
    if (begin === 0 && Object.keys(beginning).length === 0) {
      warnings.push(
        `Cannot classify cash flow for ${a.accountName}: beginning balance unavailable.`,
      );
      investingLines.push(
        line(`${a.accountName} activity`, 0, { indent: 1, unavailable: true }),
      );
      continue;
    }
    const change = end - begin;
    investingLines.push(
      line(`Purchase of ${a.accountName}`, -change, { indent: 1 }),
    );
    totalInvesting += -change;
  }

  // Financing activities: changes in long-term liabilities and equity.
  const financingLines: FinancialStatementLine[] = [];
  let totalFinancing = 0;
  const longTermAccounts = groups.liability.filter(
    (a) => a.subgroup === 'long_term_liability',
  );
  for (const a of longTermAccounts) {
    const begin = beginning[a.id] ?? 0;
    const end = -(balances.get(a.id) ?? 0);
    if (begin === 0 && Object.keys(beginning).length === 0) {
      financingLines.push(
        line(`${a.accountName} activity`, 0, { indent: 1, unavailable: true }),
      );
      continue;
    }
    const change = end - begin;
    financingLines.push(
      line(`Change in ${a.accountName}`, change, { indent: 1 }),
    );
    totalFinancing += change;
  }

  const calculatedEnding =
    beginningCash + totalOperating + totalInvesting + totalFinancing;

  const reconciles = Math.abs(calculatedEnding - endingCash) < 1;
  if (!reconciles) {
    warnings.push(
      'Cash flow statement does not reconcile to the adjusted balance sheet cash balance. Some cash movements may be unclassified.',
    );
  }
  if (!operatingComplete) {
    warnings.push(
      'Operating activities are incomplete because beginning balances are missing.',
    );
  }

  const sections: FinancialStatementSection[] = [
    {
      title: 'Operating Activities',
      lines: operatingLines,
      subtotal: line('Net Cash from Operating Activities', totalOperating, {
        isSubtotal: true,
      }),
    },
    {
      title: 'Investing Activities',
      lines: investingLines,
      subtotal: line('Net Cash from Investing Activities', totalInvesting, {
        isSubtotal: true,
      }),
    },
    {
      title: 'Financing Activities',
      lines: financingLines,
      subtotal: line('Net Cash from Financing Activities', totalFinancing, {
        isSubtotal: true,
      }),
    },
  ];

  return {
    id: `${session.id}-cash-flow`,
    closeSessionId: session.id,
    type: 'cash_flow',
    periodLabel: `Statement of Cash Flows for ${session.accountingPeriod}`,
    generatedAt: new Date().toISOString(),
    sections,
    isBalanced: reconciles,
    warnings,
    isDraft: true,
  };
}

/** Build trailing twelve months (optional). */
export function buildTrailingTwelveMonths(
  session: CloseSession,
  accounts: TrialBalanceAccount[],
  entries: JournalEntry[],
): FinancialStatement {
  // TTM = YTD (Jan-Sep) + prior year Oct-Dec.
  // We approximate using YTD income statement since prior-year Oct-Dec may be unavailable.
  const ytd = buildYtdIncomeStatement(session, accounts, entries);
  const warnings = [
    'Trailing twelve months requires prior-year October–December data, which may be unavailable.',
    ...ytd.warnings,
  ];
  return {
    ...ytd,
    id: `${session.id}-ttm`,
    type: 'trailing_twelve_months',
    periodLabel: `Trailing Twelve Months ending ${session.accountingPeriod}`,
    warnings,
  };
}

export function buildStatement(
  type: FinancialStatementType,
  session: CloseSession,
  accounts: TrialBalanceAccount[],
  entries: JournalEntry[],
): FinancialStatement {
  switch (type) {
    case 'monthly_income':
      return buildMonthlyIncomeStatement(session, accounts, entries);
    case 'ytd_income':
      return buildYtdIncomeStatement(session, accounts, entries);
    case 'balance_sheet':
      return buildBalanceSheet(session, accounts, entries);
    case 'cash_flow':
      return buildCashFlowStatement(session, accounts, entries);
    case 'trailing_twelve_months':
      return buildTrailingTwelveMonths(session, accounts, entries);
  }
}

/** Sum the lines in a section, returning the displayed subtotal. */
export function sectionTotal(
  section: FinancialStatementSection,
): Cents {
  if (section.subtotal) return section.subtotal.amount;
  return sumCents(section.lines.map((l) => l.amount));
}
