import type { CloseSession, ReportSourceChecks } from './types';
import { toMinor } from './report-data';
import { formatMoney } from './money';

export function reportChecks(session: CloseSession): { exceptions: string[]; data: string[]; review: string[]; checkedBank: boolean; checkedInvoices: boolean } {
  const source = session.result?.sourceChecks ?? session.result?.rawResponse?.sourceChecks as ReportSourceChecks | undefined;
  const exceptions: string[] = [], data: string[] = [], review: string[] = [];
  const cents = source?.moneyUnit === 'cents';
  const validUnits = source?.moneyUnit === 'cents' || source?.moneyUnit === 'major';
  const tolerance = source?.tolerance === undefined ? 0 : toMinor(source.tolerance, cents);
  const validTolerance = tolerance !== undefined && tolerance >= 0;
  let checkedBank = false, checkedInvoices = false;
  for (const bank of Array.isArray(source?.banks) ? source.banks : []) {
    const amounts = [bank.beginningBalance, bank.deposits, bank.withdrawals, bank.reportedEndingBalance].map(v => toMinor(v, cents));
    if (!validUnits || !validTolerance || amounts.some(v => v === undefined) || !samePeriod(bank.accountingPeriod, session.accountingPeriod)) {
      data.push(`Bank ${bank.label}: Unable to verify — original figures, units, tolerance, or matching period are unavailable.`); continue;
    }
    const [beginning = 0, deposits = 0, withdrawals = 0, ending = 0] = amounts;
    if (deposits < 0 || withdrawals < 0) { data.push(`Bank ${bank.label}: Unable to verify — deposits or withdrawals are invalid.`); continue; }
    checkedBank = true;
    const calculated = beginning + deposits - withdrawals, difference = calculated - ending;
    if (!Number.isSafeInteger(calculated)) { data.push(`Bank ${bank.label}: Unable to verify — monetary range exceeded.`); continue; }
    if (Math.abs(difference) > (tolerance ?? 0)) exceptions.push(`Bank ${bank.label}: calculated ${formatMoney(calculated, bank.currency ?? session.result?.currency)}, reported ${formatMoney(ending, bank.currency ?? session.result?.currency)}, difference ${formatMoney(difference, bank.currency ?? session.result?.currency)}.`);
  }
  if (!source?.banks?.length) data.push('Bank reconciliation: Unable to verify — original bank statement figures are unavailable.');
  for (const invoice of Array.isArray(source?.invoices) ? source.invoices : []) {
    const amounts = Array.isArray(invoice.lineItems) ? invoice.lineItems.map(l => toMinor(l.amount, cents)) : [];
    const stated = toMinor(invoice.statedTotal, cents);
    if (!validUnits || !validTolerance || !amounts.length || amounts.some(v => v === undefined) || stated === undefined) {
      data.push(`Invoice ${invoice.label}: Unable to verify — original line amounts, stated total, units, or tolerance are unavailable.`);
    } else {
      const calculated = amounts.reduce<number>((sum,v) => sum + (v ?? 0), 0), difference = calculated - stated;
      if (!Number.isSafeInteger(calculated)) data.push(`Invoice ${invoice.label}: Unable to verify — monetary range exceeded.`);
      else { checkedInvoices = true; if (Math.abs(difference) > (tolerance ?? 0)) exceptions.push(`Invoice ${invoice.label}: calculated ${formatMoney(calculated, invoice.currency ?? session.result?.currency)}, stated ${formatMoney(stated, invoice.currency ?? session.result?.currency)}, difference ${formatMoney(difference, invoice.currency ?? session.result?.currency)}.`); }
    }
    if (invoice.postingStatus !== 'posted') review.push(`Invoice ${invoice.label}: ${invoice.postingStatus === 'unposted' ? 'GL posting pending' : 'GL posting status unknown'}; accountant review required.`);
  }
  return { exceptions, data, review, checkedBank, checkedInvoices };
}

export function periodDate(label: string | undefined): { year: number; month: number; day: number } | undefined {
  if (!label) return undefined;
  const iso = label.match(/\b(\d{4})-(\d{2})(?:-(\d{2}))?\b/);
  const names = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const monthName = label.toLowerCase().match(new RegExp(`\\b(${names.join('|')})\\b`));
  const year = iso ? Number(iso[1]) : Number(label.match(/\b(\d{4})\b/)?.[1]);
  const month = iso ? Number(iso[2]) : monthName ? names.indexOf(monthName[1]) + 1 : 0;
  if (!year || month < 1 || month > 12) return undefined;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = iso?.[3] ? Number(iso[3]) : last;
  return day >= 1 && day <= last ? {year, month, day} : undefined;
}
export function samePeriod(a: string | undefined, b: string | undefined): boolean {
  const x = periodDate(a), y = periodDate(b);
  return !!x && !!y && x.year === y.year && x.month === y.month;
}
export function matchingComparison(label: string | undefined, current: string, ytd: boolean): boolean {
  const p = periodDate(label), c = periodDate(current);
  return !!p && !!c && p.year === c.year - 1 && p.month === c.month && (ytd ? /ytd|year.to.date/i.test(label ?? '') : !/ytd|year.to.date/i.test(label ?? ''));
}
export function closingDate(label: string): string {
  const p = periodDate(label);
  return p ? new Date(Date.UTC(p.year, p.month - 1, new Date(Date.UTC(p.year, p.month, 0)).getUTCDate())).toLocaleDateString('en-US', {month:'long', day:'numeric', year:'numeric', timeZone:'UTC'}) : label;
}