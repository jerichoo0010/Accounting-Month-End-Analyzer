import type { AccountType, CloseSession, FinancialStatement, FinancialStatementLine } from './types';
import { approvalBlockers } from './normalize';
import { balanceGroup, categorizeMessage, incomeGroup, isSuccessfulCheck } from './account-classification';
import { sourceSignedBalance, toMinor, type ReportPeriod } from './report-data';
import { reportChecks, matchingComparison, periodDate, closingDate } from './report-validation';
import { reportMapping } from './report-configuration';
import type { ReportAccountMapping } from './types';

export type DraftScenario = 'unadjusted' | 'proposed' | 'approved';
export const draftLabels: Record<DraftScenario, string> = {
  unadjusted: 'Unadjusted Draft', proposed: 'Proposed Adjusted Draft', approved: 'Approved Adjusted Draft',
};
export interface CalculationIssue { accountId: string; accountType: string; reason: string; entryId?: string }
export interface DraftStatements {
  income: FinancialStatement; balanceSheet: FinancialStatement;
  errors: CalculationIssue[]; warnings: string[];
  /** Warnings split for display: accounting review, reconciliation exceptions, technical/data quality. */
  reviewItems: string[]; reconciliationExceptions: string[]; dataWarnings: string[];
  appliedEntryIds: string[];
  adjustmentTotal: number; netIncomeImpact: number; reconciliationDifference: number;
  canExportForFinalUse: boolean;
}
const types = new Set<AccountType>(['asset', 'contra_asset', 'liability', 'equity', 'revenue', 'expense', 'contra_revenue', 'contra_equity']);
export function classifyAccount(value: unknown): AccountType | undefined {
  const key = typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
  return types.has(key as AccountType) ? key as AccountType : undefined;
}

/** Read-only projection. Source USD values are converted once to integer minor units for exact arithmetic.
 * Version-2 persisted sessions were previously migrated to cents; never rescale or rewrite those records.
 * Returned statement amounts use the existing renderer/exporter's integer-minor-unit contract.
 */
export function generateDraftStatements(session: CloseSession, scenario: DraftScenario, period: ReportPeriod = 'monthly'): DraftStatements {
  const result = session.result;
  const errors: CalculationIssue[] = [];
  const warnings: string[] = [];
  const legacyCents = result?.moneyUnit === 'cents' || (result?.moneyUnit !== 'USD' && result?.normalizedVersion === 2);
  const minor = (value: unknown) => toMinor(value, legacyCents);
  const accounts = new Map<string, { id: string; label: string; type: AccountType; signed: number; rawType: string; subgroup: string; mapping?: ReportAccountMapping }>();
  const accountAliases = new Map<string, string>();
  for (const account of result?.trialBalanceAccounts ?? []) {
    const accountId = account.accountId || account.id;
    const type = classifyAccount(account.accountType);
    const amount = type ? sourceSignedBalance(session, account, type) : undefined;
    let reason = '';
    if (!accountId) reason = 'Account ID is missing.';
    else if (accounts.has(accountId)) reason = 'Duplicate account ID.';
    else if (!type) reason = 'Unsupported or missing account classification.';
    else if (amount === undefined) reason = 'Source debit/credit balances are missing or invalid; both sides must be supplied as nonnegative two-decimal USD amounts.';
    const normal = typeof account.normalBalance === 'string' ? account.normalBalance.trim().toLowerCase() : '';
    if (normal && normal !== 'debit' && normal !== 'credit') reason = 'Normal balance must be Debit or Credit.';
    if (reason || !type || amount === undefined) {
      errors.push({ accountId: accountId || '(missing)', accountType: String(account.accountType ?? '(missing)'), reason });
      continue;
    }
    accounts.set(accountId, { id: accountId, label: account.accountName || accountId, type, signed: amount, rawType: String(account.accountType), mapping:reportMapping(session, accountId, [account.id,account.accountNumber]), subgroup: (account.subgroup ?? '').toLowerCase().replace(/[\s-]+/g, '_') });
    for (const alias of [accountId, account.id, account.accountNumber].filter(Boolean)) {
      const existing = accountAliases.get(alias);
      if (existing && existing !== accountId) errors.push({accountId:alias,accountType:String(account.accountType),reason:'Ambiguous account identifier; multiple source accounts share this identifier.'});
      else accountAliases.set(alias,accountId);
    }
  }
  if (accounts.size > 0 && [...accounts.values()].every(a => a.signed === 0)) errors.push({accountId:'(trial balance)',accountType:'(multiple)',reason:'Every source balance is zero; confirm source completeness before reconciliation.'});
  if (!result || !result.trialBalanceAccounts?.length) errors.push({ accountId: '(trial balance)', accountType: '(missing)', reason: 'No stored trial balance accounts are available.' });
  const startingIncome = () => [...accounts.values()].reduce((sum, a) => sum + (['revenue', 'contra_revenue', 'expense'].includes(a.type) ? -a.signed : 0), 0);
  const unadjustedIncome = startingIncome();
  const initialBalanceGap = [...accounts.values()].filter(a => !['revenue', 'contra_revenue', 'expense'].includes(a.type)).reduce((sum,a) => sum + a.signed,0);
  let adjustmentTotal = 0;
  const appliedEntryIds: string[] = [];
  for (const entry of result?.proposedJournalEntries ?? []) {
    const selected = !period.startsWith('prior_') && (scenario === 'approved' ? entry.status === 'Approved' : scenario === 'proposed' && ['Proposed', 'Needs Review', 'Approved'].includes(entry.status));
    if (!selected) {
      if (entry.status === 'Proposed' || entry.status === 'Needs Review') warnings.push(`Entry ${entry.entryNumber || entry.id}: accountant review pending; not applied in this scenario.`);
      const blockers = approvalBlockers(entry, result?.flaggedItems ?? []);
      if (blockers.length) warnings.push(`Entry ${entry.entryNumber || entry.id}: approval blocked — ${blockers.join('; ')}.`);
      continue;
    }
    const issues: CalculationIssue[] = [];
    const lines: { accountId: string; debit: number; credit: number }[] = [];
    if (entry.closeSessionId !== session.id) issues.push({ accountId: '(entry)', accountType: '(unknown)', entryId: entry.id, reason: 'Entry belongs to another close session.' });
    if (!Array.isArray(entry.lines) || entry.lines.length < 2) issues.push({ accountId: '(entry)', accountType: '(unknown)', entryId: entry.id, reason: 'Entry requires at least two debit/credit lines.' });
    for (const line of Array.isArray(entry.lines) ? entry.lines : []) {
      const mappedId = accountAliases.get(line.accountId);
      const account = mappedId ? accounts.get(mappedId) : undefined;
      const debit = minor(line.debit), credit = minor(line.credit);
      if (!account || debit === undefined || credit === undefined || debit < 0 || credit < 0 || (debit > 0 && credit > 0)) {
        issues.push({ accountId: line.accountId || '(missing)', accountType: account?.rawType ?? '(unknown)', entryId: entry.id, reason: !account ? 'Entry references a missing or invalid trial balance account.' : 'Debit/credit must be nonnegative two-decimal USD amounts, with only one posting side per line.' });
      } else lines.push({ accountId: account.id, debit, credit });
    }
    const debits = lines.reduce((sum, l) => sum + l.debit, 0), credits = lines.reduce((sum, l) => sum + l.credit, 0);
    if (debits !== credits || debits === 0) issues.push({ accountId: '(entry)', accountType: '(multiple)', entryId: entry.id, reason: 'Entry is unbalanced or has no posting amount; excluded from this draft.' });
    if (issues.length) {
      warnings.push(`Entry ${entry.entryNumber || entry.id} excluded: ${issues.map(i => `Account ${i.accountId} · Type ${i.accountType}: ${i.reason}`).join(' ')}`);
      if (scenario === 'approved') errors.push(...issues);
      continue;
    }
    for (const line of lines) {
      const account = accounts.get(line.accountId);
      if (account) account.signed += line.debit - line.credit;
    }
    adjustmentTotal += debits;
    appliedEntryIds.push(entry.id);
    const blockers = approvalBlockers(entry, result?.flaggedItems ?? []);
    if (blockers.length) warnings.push(`Entry ${entry.entryNumber || entry.id}: approval blocked — ${blockers.join('; ')}.`);
    if (entry.status !== 'Approved') warnings.push(`Entry ${entry.entryNumber || entry.id}: hypothetical adjustment; accountant approval pending.`);
  }
  const open = (result?.flaggedItems ?? []).filter(i => i.status !== 'Resolved');
  if (open.length) warnings.push(`${open.length} outstanding Open / Reopened items require accountant review.`);
  const checks = reportChecks(session);
  const originalFindings = [...(result?.extractionWarnings ?? []), ...(result?.processingErrors ?? []), ...(result?.comparativeFinancialData?.warnings ?? [])];
  const needsIndependentCheck = (w: string) => /bank.*(reconcil|difference|discrepan|balance)|invoice.*(total|difference|match|calcula)/i.test(w);
  if (originalFindings.some(w => /invoice/i.test(w) && needsIndependentCheck(w)) && !checks.checkedInvoices) checks.data.push('Invoice validation: Unable to verify — original invoice figures are unavailable or incomplete; historical AI arithmetic is not an active verified exception.');
  const sourceFindings = originalFindings.filter(w => !/bank.*(reconcil|difference|discrepan|balance)|invoice.*(total|difference|match|calcula)/i.test(w));
  warnings.push(...checks.review, ...checks.data, ...checks.exceptions, ...sourceFindings, ...(result?.approvalBlockers ?? []));
  if (!Object.keys(result?.beginningBalances?.accounts ?? {}).length) warnings.push('Opening balances are unavailable; retained earnings and opening balances have not been invented.');
  if (result?.beginningBalances?.notes) warnings.push(result.beginningBalances.notes);
  if (![...accounts.values()].some(a => a.type === 'equity')) warnings.push('No equity / retained earnings account is supplied; reconciliation requires accountant review.');
  const historicalMinor = (map: Record<string, number> | undefined, id: string): number | undefined => {
    const keys = [id,...[...accountAliases].filter(([,canonical])=>canonical === id).map(([alias])=>alias)];
    const values = keys.filter((key,i)=>keys.indexOf(key)===i && map?.[key] !== undefined).map(key=>minor(map?.[key]));
    return values.length && values.every(v=>v !== undefined && v === values[0]) ? values[0] : undefined;
  };
  const comp = result?.comparativeFinancialData;
  const historical = period.startsWith('prior_');
  const incomeMap = period === 'prior_ytd' ? comp?.priorYearYTD : comp?.priorYearMonthly;
  const priorMap = period === 'ytd' ? comp?.priorYearYTD : comp?.priorYearMonthly;
  const proposedPriorLabel = period === 'ytd' ? comp?.ytdLabel : comp?.monthlyLabel;
  const priorIncomeLabel = matchingComparison(proposedPriorLabel, session.accountingPeriod, period === 'ytd') ? proposedPriorLabel : undefined;
  const isIncome = (a: { type: AccountType }) => ['revenue', 'contra_revenue', 'expense'].includes(a.type);
  const normalDisplay = (a: { type: AccountType; signed: number }) => ['revenue', 'liability', 'equity', 'contra_equity'].includes(a.type) ? -a.signed : a.signed;
  // Track whether trial balance activity is monthly or cumulative year-to-date; never mix the two silently.
  const rawBasis = String(session.reportConfiguration?.basis ?? result?.trialBalancePeriodBasis ?? result?.rawResponse?.trialBalancePeriodBasis ?? result?.rawResponse?.periodBasis ?? '').toLowerCase();
  const confirmedBasis = ['monthly','ytd','year-to-date','year_to_date'].includes(rawBasis);
  const ytdBasis = confirmedBasis && rawBasis !== 'monthly';
  if (!confirmedBasis) warnings.push('Trial balance period basis is unconfirmed; current balances are shown as a draft monthly assumption, not verified monthly activity. Confirm monthly or year-to-date before relying on this report.');
  const incomeValues = new Map<string, number>();
  const priorValues = new Map<string, number>();
  for (const a of accounts.values()) {
    if (!isIncome(a)) continue;
    if (period === 'prior_balance') continue;
    let value = normalDisplay(a);
    if (historical) {
      const prior = historicalMinor(incomeMap, a.id);
      if (prior === undefined) { errors.push({ accountId: a.id, accountType: a.rawType, reason: 'Selected historical period has no reliable amount for this account.' }); continue; }
      value = prior;
    } else if (!confirmedBasis && period === 'ytd') {
      errors.push({accountId:a.id,accountType:a.rawType,reason:'Year-to-date activity cannot be calculated until the trial balance basis is confirmed.'}); continue;
    } else if (period === (ytdBasis ? 'monthly' : 'ytd')) {
      const currentDate = periodDate(session.accountingPeriod), beginningDate = periodDate(result?.beginningBalances?.periodLabel);
      if (result?.beginningBalances?.periodLabel && (!currentDate || !beginningDate || new Date(Date.UTC(currentDate.year,currentDate.month-1,1)).getTime() !== new Date(Date.UTC(beginningDate.year,beginningDate.month,1)).getTime())) { errors.push({accountId:a.id,accountType:a.rawType,reason:'Prior-month activity period is incompatible with the selected close.'}); continue; }
      const beginning = historicalMinor(result?.beginningBalances?.accounts, a.id);
      if (beginning === undefined) { errors.push({ accountId: a.id, accountType: a.rawType, reason: 'YTD requires prior-month activity / opening amounts for this account; missing history is not zero.' }); continue; }
      value = ytdBasis ? value - beginning : value + beginning;
    }
    incomeValues.set(a.id, value);
    const prior = priorIncomeLabel ? historicalMinor(priorMap, a.id) : undefined;
    if (prior !== undefined) priorValues.set(a.id, prior);
  }
  const incomeAccounts = [...accounts.values()].filter(isIncome);
  const reliablePrior = !historical && !!priorIncomeLabel && incomeAccounts.every(a => priorValues.has(a.id));
  if (!historical && !reliablePrior) warnings.push('Comparable income reporting period: Data unavailable — dates or amounts are incomplete; prior-year columns are omitted, not filled with zeros.');
  const other = (a: { subgroup: string; label: string; mapping?: ReportAccountMapping }) => (a.mapping?.incomeGroup ?? incomeGroup(a.subgroup, a.label)) === 'other';
  const salesAccounts = incomeAccounts.filter(a => ['revenue', 'contra_revenue'].includes(a.type) && !other(a));
  const operating = incomeAccounts.filter(a => a.type === 'expense' && !other(a));
  const otherAccounts = incomeAccounts.filter(other);
  const salesTotal = salesAccounts.reduce((n,a) => n + (a.type === 'contra_revenue' ? -1 : 1) * (incomeValues.get(a.id) ?? 0),0);
  const priorSales = salesAccounts.reduce((n,a) => n + (a.type === 'contra_revenue' ? -1 : 1) * (priorValues.get(a.id) ?? 0),0);
  const incomeRows = (list: typeof incomeAccounts, otherSection = false): FinancialStatementLine[] => list.map(a => {
    const sign = a.type === 'contra_revenue' || (otherSection && a.type === 'expense') ? -1 : 1;
    const amount = sign * (incomeValues.get(a.id) ?? 0);
    const prior = reliablePrior ? sign * (priorValues.get(a.id) ?? 0) : undefined;
    return { label:a.label, amount, indent:1, priorYearAmount:prior, percentOfRevenue:salesTotal === 0 ? undefined : amount/salesTotal, priorYearPercentOfRevenue:prior === undefined || priorSales === 0 ? undefined : prior/priorSales };
  });
  const sumSection = (title:string, lines:FinancialStatementLine[], label:string, final = false) => {
    const amount = lines.reduce((sum,l) => sum+l.amount,0);
    const prior = lines.length && lines.every(l => l.priorYearAmount !== undefined) ? lines.reduce((sum,l) => sum+(l.priorYearAmount ?? 0),0) : undefined;
    return {title, lines, subtotal:{label,amount,priorYearAmount:prior,isTotal:final,isSubtotal:true,percentOfRevenue:salesTotal === 0 ? undefined : amount/salesTotal,priorYearPercentOfRevenue:prior === undefined || priorSales === 0 ? undefined : prior/priorSales}};
  };
  const sales = sumSection('Sales / Revenue',incomeRows(salesAccounts),'Total Revenue');
  const expenses = sumSection('Operating Expenses',incomeRows(operating),'Total Operating Expenses');
  const noi = sales.subtotal.amount-expenses.subtotal.amount;
  const priorNoi = reliablePrior ? (sales.subtotal.priorYearAmount ?? 0)-(expenses.subtotal.priorYearAmount ?? 0) : undefined;
  const others = sumSection('Other Income/(Expenses)',incomeRows(otherAccounts,true),'Total Other Income/(Expenses)');
  if (otherAccounts.length === 0 && reliablePrior) others.subtotal.priorYearAmount = 0;
  if (otherAccounts.length === 0 && reliablePrior && priorSales !== 0) others.subtotal.priorYearPercentOfRevenue = 0;
  const netIncome = noi+others.subtotal.amount;
  const priorNet = priorNoi === undefined ? undefined : priorNoi+(others.subtotal.priorYearAmount ?? 0);
  const totalSection = (label:string, amount:number, prior:number|undefined, final=false) => ({ title: '', lines:[], subtotal:{label,amount,priorYearAmount:prior,isTotal:final,isSubtotal:true,percentOfRevenue:salesTotal === 0 ? undefined : amount/salesTotal,priorYearPercentOfRevenue:prior === undefined || priorSales === 0 ? undefined : prior/priorSales} });
  const balanceAccounts = [...accounts.values()].filter(a => !isIncome(a));
  const balanceDate = periodDate(comp?.balanceSheetLabel), currentDate = periodDate(session.accountingPeriod);
  const reliableBalancePrior = !!balanceDate && !!currentDate && new Date(Date.UTC(balanceDate.year,balanceDate.month-1,balanceDate.day)).getTime() < new Date(Date.UTC(currentDate.year,currentDate.month-1,currentDate.day)).getTime() && balanceAccounts.every(a => historicalMinor(comp?.priorYearBalanceSheet, a.id) !== undefined);
  if (!historical && !reliableBalancePrior) warnings.push('Comparable balance-sheet date is unavailable or incomplete; prior balances are not assumed to be zero.');
  const balanceRows = (list: typeof balanceAccounts): FinancialStatementLine[] => list.map(a => {
    const prior = historicalMinor(comp?.priorYearBalanceSheet, a.id);
    if (period === 'prior_balance' && prior === undefined) errors.push({accountId:a.id, accountType:a.rawType, reason:'Selected comparative balance-sheet date has no reliable amount for this account.'});
    return {label:a.label,amount:period === 'prior_balance' ? prior ?? 0 : normalDisplay(a),priorYearAmount:period === 'prior_balance' || !reliableBalancePrior ? undefined : prior,indent:1};
  });
  const group = (a: { type: AccountType; subgroup: string; label: string; mapping?: ReportAccountMapping }) => a.type === 'asset' || a.type === 'liability' ? a.mapping?.balanceGroup ?? balanceGroup(a.type, a.subgroup, a.label) : undefined;
  for(const a of balanceAccounts) {
    if((a.type === 'asset' || a.type === 'liability') && !group(a)) warnings.push(`Account ${a.id} (${a.label}): ${a.type} classification metadata is missing and no reliable rule applies; shown under Unclassified ${a.type === 'asset' ? 'Assets' : 'Liabilities'} for accountant review.`);
  }
  const currentAssets = balanceAccounts.filter(a => group(a) === 'current_asset');
  const fixedAssets = balanceAccounts.filter(a => group(a) === 'fixed_asset');
  const otherAssets = balanceAccounts.filter(a => group(a) === 'other_asset');
  const unknownAssets = balanceAccounts.filter(a => a.type === 'asset' && !group(a));
  const contraAssets = balanceAccounts.filter(a=>a.type === 'contra_asset');
  const currentLiabilities = balanceAccounts.filter(a => group(a) === 'current_liability');
  const longLiabilities = balanceAccounts.filter(a => group(a) === 'long_term_liability');
  const unknownLiabilities = balanceAccounts.filter(a=>a.type === 'liability' && !group(a));
  const fixedRows = [...balanceRows(fixedAssets), ...balanceRows(contraAssets)];
  const assetSections = [sumSection('Current Assets',balanceRows(currentAssets),'Total Current Assets'),sumSection('Fixed Assets',fixedRows,'Net Fixed Assets')];
  if(otherAssets.length) assetSections.push(sumSection('Other Assets',balanceRows(otherAssets),'Total Other Assets'));
  if(unknownAssets.length) assetSections.push(sumSection('Unclassified Assets',balanceRows(unknownAssets),'Total Unclassified Assets'));
  const liabilitySections = [sumSection('Current Liabilities',balanceRows(currentLiabilities),'Total Current Liabilities'),sumSection('Long-Term Liabilities',balanceRows(longLiabilities),'Total Long-Term Liabilities')];
  if(unknownLiabilities.length) liabilitySections.push(sumSection('Unclassified Liabilities',balanceRows(unknownLiabilities),'Total Unclassified Liabilities'));
  const assetTotal=assetSections.reduce((n,s)=>n+s.subtotal.amount,0);
  const liabilityTotal=liabilitySections.reduce((n,s)=>n+s.subtotal.amount,0);
  const equityAccounts = balanceAccounts.filter(a=>['equity','contra_equity'].includes(a.type));
  const equityOrder = (a: typeof equityAccounts[number]) => a.mapping?.equityGroup === 'capital' ? 0 : a.mapping?.equityGroup === 'retained' ? 1 : a.mapping?.equityGroup === 'earnings' ? 2 : /capital|contributions?/i.test(a.label) ? 0 : /retained/i.test(a.label) ? 1 : 2;
  const equityRows=balanceRows(equityAccounts.sort((a,b)=>equityOrder(a)-equityOrder(b)));
  const earningsAccount=(result?.trialBalanceAccounts ?? []).find(a=>reportMapping(session,a.accountId || a.id,[a.id,a.accountNumber])?.equityGroup === 'earnings' || a.includesCurrentPeriodEarnings === true || /^(current(_period)?_earnings|current_year_earnings|net_income)$/.test((a.subgroup ?? '').toLowerCase().replace(/[ -]+/g,'_')));
  const currentEarnings=startingIncome();
  // A balanced TB already includes earnings in equity: do not add the income total twice.
  const earningsAlreadyIncluded = !!earningsAccount || initialBalanceGap === 0;
  const earningsToAdd = earningsAlreadyIncluded ? currentEarnings-unadjustedIncome : currentEarnings;
  if(period !== 'prior_balance' && earningsToAdd !== 0) equityRows.push({label:earningsAlreadyIncluded ? 'Current-period earnings adjustment' : 'Current-period earnings (not closed to equity)',amount:earningsToAdd,indent:1});
  else if(period !== 'prior_balance' && currentEarnings !== 0) warnings.push('Current-period earnings are already included in supplied equity or the source trial balance balances without an additional earnings posting; earnings were not added twice.');
  const equity=sumSection('Equity',equityRows,'Total Equity');
  if (!historical && reliableBalancePrior) {
    for (const s of [...assetSections, ...liabilitySections]) if (s.lines.length === 0) s.subtotal.priorYearAmount = 0;
    equity.subtotal.priorYearAmount=balanceAccounts.filter(a=>['equity','contra_equity'].includes(a.type)).reduce((sum,a)=>sum+(historicalMinor(comp?.priorYearBalanceSheet, a.id) ?? 0),0);
  }
  const totalLE=liabilityTotal+equity.subtotal.amount;
  const difference=assetTotal-totalLE;
  if(difference !== 0) warnings.push(`Balance sheet difference ${difference / 100}:  Total Assets do not equal Total Liabilities & Equity. Potentially affected accounts: ${[...unknownAssets, ...unknownLiabilities, ...balanceAccounts.filter(a=>a.type==='equity')].map(a=>a.label).join(', ') || 'review all balance-sheet accounts'}.`);
  const reportDate = historical ? period === 'prior_ytd' ? comp?.ytdLabel : period === 'prior_balance' ? comp?.balanceSheetLabel : comp?.monthlyLabel : period === 'ytd' ? `Year-to-Date ended ${closingDate(session.accountingPeriod)}` : `For the Month Ended ${closingDate(session.accountingPeriod)}`;
  const common={currency:result?.currency ?? 'USD',scenarioLabel:draftLabels[scenario],closeSessionId:session.id,generatedAt:new Date().toISOString(),warnings:[...new Set(warnings)],isDraft:true,currentColumnLabel:historical ? reportDate ?? 'Historical period' : session.accountingPeriod};
  const income:FinancialStatement={...common,id:`${session.id}-${scenario}-${period}-income`,type:period === 'ytd' || period === 'prior_ytd' ? 'ytd_income' : 'monthly_income',reportTitle:result?.reportFormat?.incomeStatementTitle ?? 'Income Statement',reportingPeriod:reportDate,periodLabel:`Income Statement · ${reportDate} · ${draftLabels[scenario]}`,priorColumnLabel:reliablePrior ? priorIncomeLabel : undefined,isBalanced:errors.length === 0,sections:[sales,expenses,totalSection('Net Operating Income',noi,priorNoi),others,totalSection('Net Income/(Loss)',netIncome,priorNet,true)]};
  const balanceSheet:FinancialStatement={...common,id:`${session.id}-${scenario}-${period}-balance`,type:'balance_sheet',reportTitle:result?.reportFormat?.balanceSheetTitle ?? 'Balance Sheet',reportingPeriod:period === 'prior_balance' ? comp?.balanceSheetLabel : `As of ${closingDate(session.accountingPeriod)}`,periodLabel:`Balance Sheet · ${session.accountingPeriod} · ${draftLabels[scenario]}`,priorColumnLabel:!historical && reliableBalancePrior ? comp?.balanceSheetLabel : undefined,isBalanced:errors.length === 0 && difference === 0,sections:[...assetSections,totalSection('Total Assets',assetTotal,undefined,true),...liabilitySections,totalSection('Total Liabilities',liabilityTotal,undefined),equity,totalSection('Total Liabilities & Equity',totalLE,undefined,true)]};
  if (!historical && reliableBalancePrior) {
    const totalAssets = balanceSheet.sections.find(s=>s.subtotal?.label === 'Total Assets')?.subtotal;
    const totalLiabilitiesEquity = balanceSheet.sections.find(s=>s.subtotal?.label === 'Total Liabilities & Equity')?.subtotal;
    if(totalAssets) totalAssets.priorYearAmount=assetSections.reduce((sum,s)=>sum+(s.subtotal.priorYearAmount ?? 0),0);
    const totalLiabilities = balanceSheet.sections.find(s=>s.subtotal?.label === 'Total Liabilities')?.subtotal;
    if(totalLiabilities) totalLiabilities.priorYearAmount=liabilitySections.reduce((sum,s)=>sum+(s.subtotal.priorYearAmount ?? 0),0);
    if(totalLiabilitiesEquity) totalLiabilitiesEquity.priorYearAmount=liabilitySections.reduce((sum,s)=>sum+(s.subtotal.priorYearAmount ?? 0),0)+(equity.subtotal.priorYearAmount ?? 0);
  }
  if(historical && scenario !== 'unadjusted') warnings.push('Historical reporting uses stored historical figures; current-period journal adjustments are not applied to comparative periods.');
  income.warnings=[...new Set(warnings.map(w=>w.trim()).filter(w=>w && !isSuccessfulCheck(w)))];balanceSheet.warnings=income.warnings;
  const byCategory=(c:string)=>income.warnings.filter(w=> checks.data.includes(w) ? c === 'data' : checks.review.includes(w) ? c === 'review' : checks.exceptions.includes(w) ? c === 'reconciliation' : categorizeMessage(w)===c);
  return {income,balanceSheet,errors,warnings:income.warnings,reviewItems:byCategory('review'),reconciliationExceptions:byCategory('reconciliation'),dataWarnings:byCategory('data'),appliedEntryIds,adjustmentTotal,netIncomeImpact:historical ? 0 : startingIncome()-unadjustedIncome,reconciliationDifference:difference,canExportForFinalUse:scenario === 'approved' && errors.length === 0 && income.warnings.length === 0 && difference === 0};
}
