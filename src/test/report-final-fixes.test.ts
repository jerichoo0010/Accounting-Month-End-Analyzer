import { describe, it, expect } from 'vitest';
import { greenlineSession } from './draft-statements.test';
import { generateDraftStatements } from '@/lib/draft-statements';
import { reportChecks, closingDate } from '@/lib/report-validation';
import { applyReportConfiguration } from '@/lib/report-configuration';
import { availableReportPeriods } from '@/lib/report-data';

describe('final report safety rules', () => {
  it('independently recalculates bank figures and removes disproven AI exceptions without altering audit data', () => {
    const s=greenlineSession(true); if(!s.result)throw Error('fixture');
    s.result.sourceChecks={moneyUnit:'major',banks:[{id:'checking',label:'Checking',accountingPeriod:s.accountingPeriod,beginningBalance:59900,deposits:75400,withdrawals:50980,reportedEndingBalance:84320}]};
    s.result.extractionWarnings=['Bank reconciliation difference: $400.00'];
    const before=structuredClone(s); const d=generateDraftStatements(s,'unadjusted');
    expect(reportChecks(s).exceptions).toEqual([]);expect(d.reconciliationExceptions.some(w=>w.includes('$400.00'))).toBe(false);expect(s).toEqual(before);
  });
  it('uses exact arithmetic and configured tolerance for real bank differences', () => {
    const s=greenlineSession();if(!s.result)throw Error('fixture');
    s.result.sourceChecks={moneyUnit:'major',tolerance:0.01,banks:[{id:'b',label:'Checking',accountingPeriod:s.accountingPeriod,beginningBalance:0.1,deposits:0.2,withdrawals:0,reportedEndingBalance:0.29}]};
    expect(reportChecks(s).exceptions).toEqual([]);
    s.result.sourceChecks.tolerance=0;
    expect(reportChecks(s).exceptions[0]).toContain('calculated $0.30, reported $0.29, difference $0.01');
  });
  it('does not accept absent source amounts or incompatible banking periods', () => {
    const s=greenlineSession();if(!s.result)throw Error('fixture');
    s.result.sourceChecks={moneyUnit:'major',banks:[{id:'b',label:'Checking',accountingPeriod:'August 2026',beginningBalance:1,deposits:0,withdrawals:0,reportedEndingBalance:1}]};
    expect(reportChecks(s).checkedBank).toBe(false);expect(reportChecks(s).data[0]).toContain('Unable to verify');
  });
  it('matching invoice lines pass arithmetic but never imply GL posting or item resolution', () => {
    const s=greenlineSession(true);if(!s.result)throw Error('fixture');
    s.result.sourceChecks={moneyUnit:'major',invoices:[{id:'i',label:'Invoice',statedTotal:0.3,lineItems:[{amount:0.1},{amount:0.2}],postingStatus:'unknown'}]};
    const before=structuredClone(s), checks=reportChecks(s);
    expect(checks.exceptions).toEqual([]);expect(checks.review[0]).toContain('GL posting status unknown');expect(s).toEqual(before);
    const invoice=s.result.sourceChecks.invoices?.[0];if(!invoice)throw Error('fixture');invoice.statedTotal=0.4;
    expect(reportChecks(s).exceptions[0]).toContain('difference -$0.10');
  });
  it('company-specific classification overrides interest-name fallback without changing net income', () => {
    const s=greenlineSession();if(!s.result)throw Error('fixture');
    const e=s.result.trialBalanceAccounts.find(a=>a.id==='expense');if(!e)throw Error('fixture');e.accountName='Interest Expense';
    const before=generateDraftStatements(s,'unadjusted');
    const confirmed=applyReportConfiguration(s,{accountMappings:{expense:{incomeGroup:'operating'}},confirmedAt:'2026-11-08T00:00:00Z',confirmedBy:'accountant-id'});
    const after=generateDraftStatements(confirmed,'unadjusted');
    expect(after.income.sections[1].subtotal?.amount).toBe(200000);expect(after.income.sections.at(-1)?.subtotal?.amount).toBe(before.income.sections.at(-1)?.subtotal?.amount);
    expect(confirmed.result).toEqual(s.result);expect(confirmed.editHistory[0].user).toBe('accountant-id');expect(confirmed.editHistory[0].details).toContain('previous');
  });
  it('unknown basis stays unconfirmed and cannot silently produce YTD activity', () => {
    const s=greenlineSession();if(!s.result)throw Error('fixture');delete s.result.trialBalancePeriodBasis;
    expect(generateDraftStatements(s,'unadjusted').dataWarnings.some(w=>w.includes('unconfirmed'))).toBe(true);
    expect(generateDraftStatements(s,'unadjusted','ytd').errors).toHaveLength(2);
    const c=applyReportConfiguration(s,{basis:'ytd',confirmedBy:'accountant',confirmedAt:'2026-11-08'});
    expect(generateDraftStatements(c,'unadjusted','ytd').income.sections.at(-1)?.subtotal?.amount).toBe(300000);
    expect(c.result).toEqual(s.result);
  });
  it('rejects incompatible comparison periods and preserves missing values instead of zero', () => {
    const s=greenlineSession();if(!s.result)throw Error('fixture');
    s.result.comparativeFinancialData={monthlyLabel:'August 2025',priorYearMonthly:{revenue:10,expense:2}};
    expect(availableReportPeriods(s).map(p=>p.value)).not.toContain('prior_monthly');
    expect(generateDraftStatements(s,'unadjusted').income.priorColumnLabel).toBeUndefined();
    s.result.comparativeFinancialData.monthlyLabel='September 2025';delete s.result.comparativeFinancialData.priorYearMonthly?.expense;
    expect(availableReportPeriods(s).map(p=>p.value)).not.toContain('prior_monthly');
  });
  it('rejects prior activity from a nonpreceding month', () => {
    const s=greenlineSession();if(!s.result)throw Error('fixture');s.result.beginningBalances={periodLabel:'July 2026',accounts:{revenue:100,expense:20}};
    expect(generateDraftStatements(s,'unadjusted','ytd').errors[0].reason).toContain('incompatible');
  });
  it('derives actual closing dates dynamically', () => { expect(closingDate('February 2024')).toBe('February 29, 2024');expect(closingDate('2026-09')).toBe('September 30, 2026'); });
  it('cannot move an asset into a liability section through presentation mappings', () => {
    expect(()=>applyReportConfiguration(greenlineSession(),{accountMappings:{cash:{balanceGroup:'long_term_liability'}},confirmedBy:'accountant',confirmedAt:'2026-11-08'})).toThrow('existing account type');
  });
});