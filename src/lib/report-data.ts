import type { CloseSession, TrialBalanceAccount, AccountType } from './types';
import { matchingComparison, periodDate } from './report-validation';
export type ReportPeriod = 'monthly' | 'ytd' | 'prior_monthly' | 'prior_ytd' | 'prior_balance';
export function toMinor(value: unknown, cents: boolean): number | undefined {
  let parsed = value;
  if (typeof value === 'string') {
    const clean = value.trim().replace(/[$,]/g, '');
    if (!/^-?\d+(\.\d{1,2})?$/.test(clean)) return undefined;
    parsed = Number(clean);
  }
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return undefined;
  const scaled = cents ? parsed : parsed * 100;
  const rounded = Math.round(scaled);
  return Number.isSafeInteger(rounded) && Math.abs(scaled - rounded) < 0.00001 ? rounded : undefined;
}
export function sourceSignedBalance(session: CloseSession, account: TrialBalanceAccount, type: AccountType): number | undefined {
  const result = session.result;
  const storedCents = result?.moneyUnit === 'cents' || (result?.moneyUnit !== 'USD' && result?.normalizedVersion === 2);
  const rawAccounts = result?.rawResponse?.trialBalanceAccounts;
  const keys = new Set([account.accountId, account.id, account.accountNumber].filter(Boolean).map(String));
  const matches = Array.isArray(rawAccounts) ? rawAccounts.filter(a => a && typeof a === 'object' && [a.accountId, a.id, a.accountNumber].some(id => id !== undefined && keys.has(String(id)))) : [];
  if (matches.length > 1) return undefined;
  const raw = matches[0];
  if (Array.isArray(rawAccounts) && rawAccounts.length > 0 && !raw) return undefined;
  const hasSides = (a: Record<string, unknown>) => a.debit !== undefined || a.credit !== undefined;
  const source = raw && hasSides(raw) ? raw : hasSides(account as unknown as Record<string, unknown>) ? account : undefined;
  if (source) {
    const cents = source === raw ? false : account.sourceBalancesUnit === 'cents';
    // An explicitly supplied zero is reliable; an absent posting side is not invented.
    const debit = toMinor(source.debit, cents), credit = toMinor(source.credit, cents);
    return debit !== undefined && credit !== undefined && debit >= 0 && credit >= 0 ? debit - credit : undefined;
  }
  // Compatibility only for records that genuinely supplied the legacy normal-side balance.
  if (raw && raw.unadjustedBalance === undefined) return undefined;
  const amount = toMinor(account.unadjustedBalance, storedCents);
  if (amount === undefined) return undefined;
  const normal = account.normalBalance?.toLowerCase();
  const debitNormal = normal ? normal === 'debit' : ['asset', 'expense', 'contra_revenue', 'contra_equity'].includes(type);
  return debitNormal ? amount : -amount;
}
export function availableReportPeriods(session: CloseSession, balance = false): { value: ReportPeriod; label: string }[] {
  const comp = session.result?.comparativeFinancialData;
  const periods: { value: ReportPeriod; label: string }[] = balance ? [{ value: 'monthly', label: 'Current Period' }] : [{ value: 'monthly', label: 'Monthly' }, { value: 'ytd', label: 'Year-to-Date' }];
  const accounts = session.result?.trialBalanceAccounts ?? [];
  const complete = (map: Record<string, number> | undefined, income: boolean) => accounts.filter(a => income === ['revenue','expense','contra_revenue'].includes(a.accountType.toLowerCase().replace(/[ -]+/g,'_'))).every(a => {
    const keys = [...new Set([a.accountId,a.id,a.accountNumber].filter((key): key is string => !!key))];
    const values = keys.filter(key => map?.[key] !== undefined).map(key => toMinor(map?.[key], session.result?.moneyUnit === 'cents' || (session.result?.moneyUnit !== 'USD' && session.result?.normalizedVersion === 2)));
    return values.length > 0 && values.every(value => value !== undefined && value === values[0]);
  });
  const previous = periodDate(comp?.balanceSheetLabel), current = periodDate(session.accountingPeriod);
  const older = previous && current && Date.UTC(previous.year,previous.month-1,previous.day) < Date.UTC(current.year,current.month-1,current.day);
  if (balance && older && comp?.balanceSheetLabel && complete(comp.priorYearBalanceSheet, false)) periods.push({ value: 'prior_balance', label: comp.balanceSheetLabel });
  if (!balance && comp?.monthlyLabel && matchingComparison(comp.monthlyLabel, session.accountingPeriod, false) && complete(comp.priorYearMonthly, true)) periods.push({ value: 'prior_monthly', label: comp.monthlyLabel });
  if (!balance && comp?.ytdLabel && matchingComparison(comp.ytdLabel, session.accountingPeriod, true) && complete(comp.priorYearYTD, true)) periods.push({ value: 'prior_ytd', label: comp.ytdLabel });
  return periods;
}