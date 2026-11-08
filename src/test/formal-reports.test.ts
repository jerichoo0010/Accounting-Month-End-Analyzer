import { describe, expect, it } from 'vitest';
import { greenlineSession } from './draft-statements.test';
import { generateDraftStatements } from '@/lib/draft-statements';
import { availableReportPeriods } from '@/lib/report-data';

function debitCreditSession() {
  const s=greenlineSession(true);if(!s.result)throw new Error('fixture');
  const raw=s.result.rawResponse?.trialBalanceAccounts;
  if(!Array.isArray(raw))throw new Error('fixture');
  for(const a of raw){const debit=a.normalBalance==='Debit';a.debit=debit ? a.unadjustedBalance : 0;a.credit=debit ? 0 : a.unadjustedBalance;delete a.unadjustedBalance;}
  for(const a of s.result.trialBalanceAccounts)a.unadjustedBalance=0;
  return s;
}
describe('formal financial report rules',()=>{
  it('recovers nonzero source debit/credit balances despite zero legacy mapped fields without rewriting records',()=>{
    const s=debitCreditSession(),before=structuredClone(s);
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.balanceSheet.sections.find(s=>s.subtotal?.label==='Total Assets')?.subtotal?.amount).toBe(900000);
    expect(d.reconciliationDifference).toBe(0);expect(s).toEqual(before);
  });
  it('does not mask absent debit/credit sides as zero or claim balanced',()=>{
    const s=debitCreditSession();const raw=s.result?.rawResponse?.trialBalanceAccounts;
    if(!Array.isArray(raw))throw new Error('fixture');delete raw[0].credit;
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.errors[0]?.accountId).toBe('cash');expect(d.balanceSheet.isBalanced).toBe(false);
  });
  it('keeps opposite-side balances correctly signed',()=>{
    const s=debitCreditSession();const raw=s.result?.rawResponse?.trialBalanceAccounts;
    if(!Array.isArray(raw))throw new Error('fixture');raw[0].debit=0;raw[0].credit=100;
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.balanceSheet.sections.flatMap(s=>s.lines).find(l=>l.label==='Cash')?.amount).toBe(-10000);
  });
  it('computes YTD only with complete preceding-month activity',()=>{
    const s=greenlineSession();if(!s.result)throw new Error('fixture');
    expect(generateDraftStatements(s,'unadjusted','ytd').errors.map(e=>e.accountId)).toEqual(['revenue','expense']);
    s.result.beginningBalances.accounts={revenue:20000,expense:12000};
    expect(generateDraftStatements(s,'unadjusted','ytd').income.sections.at(-1)?.subtotal?.amount).toBe(1100000);
  });
  it('uses matching monthly/YTD comparisons and distinct revenue denominators',()=>{
    const s=greenlineSession();if(!s.result)throw new Error('fixture');
    s.result.comparativeFinancialData={monthlyLabel:'September 2025',ytdLabel:'YTD September 2025',priorYearMonthly:{revenue:4000,expense:1000},priorYearYTD:{revenue:18000,expense:10000}};
    s.result.beginningBalances.accounts={revenue:20000,expense:12000};
    const monthly=generateDraftStatements(s,'unadjusted');const ytd=generateDraftStatements(s,'unadjusted','ytd');
    expect(monthly.income.sections[1]?.lines[0]?.percentOfRevenue).toBe(.4);
    expect(monthly.income.sections[1]?.lines[0]?.priorYearPercentOfRevenue).toBe(.25);
    expect(ytd.income.sections[0]?.lines[0]?.priorYearAmount).toBe(1800000);
    expect(availableReportPeriods(s).map(p=>p.value)).toContain('prior_ytd');
  });
  it('does not apply current entries to stored historical report periods',()=>{
    const s=greenlineSession();if(!s.result)throw new Error('fixture');s.result.comparativeFinancialData={monthlyLabel:'September 2025',priorYearMonthly:{revenue:4000,expense:1000}};
    const d=generateDraftStatements(s,'proposed','prior_monthly');
    expect(d.adjustmentTotal).toBe(0);expect(d.income.sections.at(-1)?.subtotal?.amount).toBe(300000);
  });
  it('does not double count current earnings already supplied in equity',()=>{
    const s=greenlineSession();const equity=s.result?.trialBalanceAccounts.find(a=>a.id==='equity');if(!equity)throw new Error('fixture');equity.unadjustedBalance=7000;
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.reconciliationDifference).toBe(0);
    expect(d.balanceSheet.sections.find(s=>s.title==='Equity')?.lines.map(l=>l.label)).toEqual(['Retained earnings']);
  });
  it('groups common accounts by documented rules and leaves unrecognized ones unclassified with a warning',()=>{
    const s=greenlineSession();const cash=s.result?.trialBalanceAccounts.find(a=>a.id==='cash');if(!cash)throw new Error('fixture');
    expect(generateDraftStatements(s,'unadjusted').balanceSheet.sections.find(x=>x.title==='Current Assets')?.lines[0]?.label).toBe('Cash');
    cash.accountName='Zeta holding';
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.balanceSheet.sections.find(x=>x.title==='Unclassified Assets')?.lines[0]?.label).toBe('Zeta holding');
    expect(d.dataWarnings.some(w=>w.includes('Zeta holding'))).toBe(true);
  });
  it('never assumes a loan is long-term without maturity metadata',()=>{
    const s=greenlineSession();const p=s.result?.trialBalanceAccounts.find(a=>a.id==='payable');if(!p)throw new Error('fixture');
    p.accountName='Equipment Loan';
    expect(generateDraftStatements(s,'unadjusted').balanceSheet.sections.find(x=>x.title==='Unclassified Liabilities')?.lines[0]?.label).toBe('Equipment Loan');
    p.subgroup='Long-Term';
    expect(generateDraftStatements(s,'unadjusted').balanceSheet.sections.find(x=>x.title==='Long-Term Liabilities')?.lines[0]?.label).toBe('Equipment Loan');
  });
  it('presents accumulated depreciation as a reduction inside Net Fixed Assets',()=>{
    const d=generateDraftStatements(greenlineSession(),'unadjusted');
    const fixed=d.balanceSheet.sections.find(x=>x.title==='Fixed Assets');
    expect(fixed?.lines.some(l=>l.label==='Accumulated depreciation'&&l.amount<0)).toBe(true);
    expect(d.balanceSheet.sections.some(x=>x.subtotal?.label==='Total Liabilities')).toBe(true);
  });
  it('places interest expense under Other Income/(Expenses) by default',()=>{
    const s=greenlineSession();const e=s.result?.trialBalanceAccounts.find(a=>a.id==='expense');if(!e)throw new Error('fixture');
    e.accountName='Interest Expense';
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.income.sections.find(x=>x.title==='Other Income/(Expenses)')?.lines[0]?.label).toBe('Interest Expense');
  });
  it('derives monthly activity from a YTD-basis trial balance only with prior-month amounts',()=>{
    const s=greenlineSession();if(!s.result)throw new Error('fixture');s.result.trialBalancePeriodBasis='ytd';
    expect(generateDraftStatements(s,'unadjusted','monthly').errors.map(e=>e.accountId)).toEqual(['revenue','expense']);
    s.result.beginningBalances.accounts={revenue:2000,expense:1000};
    const sales=generateDraftStatements(s,'unadjusted','monthly').income.sections[0]?.subtotal?.amount;
    const ytd=generateDraftStatements(s,'unadjusted','ytd').income.sections[0]?.subtotal?.amount;
    expect((ytd??0)-(sales??0)).toBe(200000);
  });
  it('does not show successful checks as warnings and deduplicates repeats',()=>{
    const s=greenlineSession();if(!s.result)throw new Error('fixture');
    s.result.extractionWarnings=['Invoice total matches line items.','Bank reconciliation difference of $12.00','Bank reconciliation difference of $12.00'];
    s.result.sourceChecks={moneyUnit:'major', banks:[{id:'bank',label:'Checking',accountingPeriod:s.accountingPeriod,beginningBalance:100,deposits:20,withdrawals:0,reportedEndingBalance:108}]};
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.warnings.some(w=>w.includes('matches'))).toBe(false);
    expect(d.reconciliationExceptions.filter(w=>w.includes('$12.00'))).toHaveLength(1);
  });
  it('retains supplied comparative equity in total liabilities and equity without fabricated prior earnings',()=>{
    const s=greenlineSession();if(!s.result)throw new Error('fixture');
    s.result.comparativeFinancialData={balanceSheetLabel:'August 2026',priorYearBalanceSheet:{cash:8000,contra:-500,payable:1500,equity:6000}};
    const d=generateDraftStatements(s,'proposed');
    expect(d.balanceSheet.sections.find(s=>s.subtotal?.label==='Total Liabilities & Equity')?.subtotal?.priorYearAmount).toBe(750000);
    expect(d.balanceSheet.sections.find(s=>s.title==='Equity')?.subtotal?.priorYearAmount).toBe(600000);
  });
});