import { describe, expect, it } from 'vitest';
import { greenlineSession } from './draft-statements.test';
import { generateDraftStatements } from '@/lib/draft-statements';
import { normalizeTrialBalance } from '@/lib/normalize';

const source = [
  ['1000','Operating Checking','Asset',84320,0],
  ['1200','Accounts Receivable','Asset',41800,0],
  ['1300','Prepaid Insurance','Asset',3600,0],
  ['1500','Equipment','Asset',144000,0],
  ['1510','Accumulated Depreciation','Contra Asset',0,38400],
  ['2000','Accounts Payable','Liability',0,18450],
  ['2200','Accrued Payroll','Liability',0,0],
  ['2500','Equipment Loan','Liability',0,62000],
  ['3000',"Owner's Capital",'Equity',0,50000],
  ['3900','Retained Earnings','Equity',0,66670],
  ['4000','Revenue','Revenue',0,96500],
  ['6000','Expenses','Expense',58300,0],
].map(([accountId,accountName,accountType,debit,credit])=>({accountId:String(accountId),accountName:String(accountName),accountType:String(accountType),debit:Number(debit),credit:Number(credit)}));

function persistedSeptember() {
  const s=greenlineSession(true);
  if(!s.result) throw new Error('fixture');
  s.result.rawResponse={trialBalanceAccounts:structuredClone(source)};
  s.result.trialBalanceAccounts=normalizeTrialBalance(source).map((a,i)=>({...a,id:`acct-${i}`,unadjustedBalance:0}));
  s.result.proposedJournalEntries=s.result.proposedJournalEntries.slice(0,1).map(e=>({...e,lines:e.lines.map((l,i)=>({...l,accountId:i===0?'6000':'2200'}))}));
  return s;
}

describe('September accountId-only source regression',()=>{
  for(const [label,amount] of [
    ['Operating Checking',84320],['Accounts Receivable',41800],['Prepaid Insurance',3600],
    ['Equipment',144000],['Accumulated Depreciation',-38400],['Accounts Payable',18450],
    ['Equipment Loan',62000],["Owner's Capital",50000],['Retained Earnings',66670],
  ] as const) it(`reports ${label} at its required source value`,()=>{
    const d=generateDraftStatements(persistedSeptember(),'unadjusted');
    expect(d.balanceSheet.sections.flatMap(s=>s.lines).find(l=>l.label===label)?.amount).toBe(amount*100);
  });
  it('preserves incoming source identifiers at ingestion',()=>{
    expect(normalizeTrialBalance(source).map(a=>a.id)).toEqual(source.map(a=>a.accountId));
  });
  it('uses the source income and includes $38,200 earnings once',()=>{
    const d=generateDraftStatements(persistedSeptember(),'unadjusted');
    expect(d.income.sections.at(-1)?.subtotal?.amount).toBe(3820000);
    expect(d.balanceSheet.sections.find(s=>s.title==='Equity')?.subtotal?.amount).toBe(15487000);
    expect(d.reconciliationDifference).toBe(0);
  });
  it('maps legacy synthetic account IDs and applies selected entries once without modifying records',()=>{
    const s=persistedSeptember(),before=structuredClone(s);
    expect(generateDraftStatements(s,'unadjusted').adjustmentTotal).toBe(0);
    expect(generateDraftStatements(s,'proposed').adjustmentTotal).toBe(180000);
    expect(generateDraftStatements(s,'proposed').netIncomeImpact).toBe(-180000);
    expect(generateDraftStatements(s,'approved').adjustmentTotal).toBe(0);
    expect(s).toEqual(before);
    if(!s.result?.proposedJournalEntries[0])throw new Error('fixture');
    s.result.proposedJournalEntries[0].status='Approved';
    expect(generateDraftStatements(s,'approved').adjustmentTotal).toBe(180000);
  });
  it('rejects a zeroed legacy field when raw source identifiers do not match',()=>{
    const s=persistedSeptember();if(!s.result)throw new Error('fixture');
    s.result.trialBalanceAccounts[0]={...s.result.trialBalanceAccounts[0],id:'unmatched',accountId:'unmatched'};
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.errors.some(e=>e.accountId==='unmatched')).toBe(true);
    expect(d.balanceSheet.isBalanced).toBe(false);
  });
  it('does not claim reconciliation for an all-zero source',()=>{
    const s=persistedSeptember();if(!s.result)throw new Error('fixture');
    const zero=source.map(a=>({...a,debit:0,credit:0}));
    s.result.rawResponse={trialBalanceAccounts:zero};s.result.trialBalanceAccounts=normalizeTrialBalance(zero);
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.errors.some(e=>e.reason.includes('Every source balance is zero'))).toBe(true);
    expect(d.balanceSheet.isBalanced).toBe(false);
  });
  it('reports a source imbalance instead of forcing equity to balance',()=>{
    const s=persistedSeptember();if(!s.result?.rawResponse)throw new Error('fixture');
    const changed=structuredClone(source);changed[0].debit+=1;s.result.rawResponse.trialBalanceAccounts=changed;
    const d=generateDraftStatements(s,'unadjusted');
    expect(d.reconciliationDifference).toBe(100);expect(d.balanceSheet.isBalanced).toBe(false);
  });
});