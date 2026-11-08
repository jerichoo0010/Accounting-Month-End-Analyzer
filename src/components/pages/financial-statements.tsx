import { useMemo, useState } from 'react';
import { AlertTriangle, Download, FileBarChart, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/empty-state';
import { formatMoney } from '@/lib/money';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { availableReportPeriods, type ReportPeriod } from '@/lib/report-data';
import { exportReportExcel } from '@/lib/report-export';
import { downloadFile, printStatement, statementToHTML } from '@/lib/export';
import { draftLabels, generateDraftStatements, type DraftScenario } from '@/lib/draft-statements';
import type { CloseSession, FinancialStatement } from '@/lib/types';
import { ReportConfigurationControls } from '@/components/report-configuration-controls';

export function FinancialStatementsTab({ session }: { session: CloseSession }) {
  const [scenario, setScenario] = useState<DraftScenario>('unadjusted');
  const [statementType, setStatementType] = useState<'income' | 'balanceSheet'>('income');
  const [period, setPeriod] = useState<ReportPeriod>('monthly');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const periods = availableReportPeriods(session, statementType === 'balanceSheet');
  const effectivePeriod = periods.some(p => p.value === period) ? period : 'monthly';
  const draft = useMemo(() => generateDraftStatements(session, scenario, effectivePeriod), [session, scenario, effectivePeriod]);
  if (!session.result) return <EmptyState icon={FileBarChart} title="No data available" description={session.lastError ?? 'This session has no analysis results.'} />;
  const statement = draft[statementType];
  const exportDraft = () => {
    if (draft.errors.length) return;
    downloadFile(`${statement.id}-draft.html`, statementToHTML(statement, session.companyName), 'text/html');
  };
  return <div className="space-y-6">
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div><h2 className="text-lg font-semibold text-foreground">Financial Statements</h2><p className="text-sm text-muted-foreground">{session.companyName} · {session.accountingPeriod}</p></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={exportDraft} disabled={draft.errors.length > 0}><Download className="mr-2 h-4 w-4" />Export Draft HTML</Button>
        <Button variant="outline" disabled={draft.errors.length > 0 || exporting} onClick={async () => { setExporting(true); setExportError(null); try { await exportReportExcel(statement, session.companyName); } catch { setExportError('Excel export could not be created. Please try again.'); } finally { setExporting(false); } }}><Download className="mr-2 h-4 w-4" />{exporting ? 'Preparing Excel…' : 'Excel'}</Button>
        <Button variant="outline" disabled={draft.errors.length > 0} onClick={() => { if (!draft.errors.length) printStatement(statement, session.companyName); }}><Printer className="mr-2 h-4 w-4" />Print Draft / PDF</Button>
      </div>
    </div>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <div className="min-w-0"><label className="mb-2 block text-xs font-medium text-muted-foreground">Report</label><Select value={statementType} onValueChange={v => { if (v === 'income' || v === 'balanceSheet') setStatementType(v); }}><SelectTrigger aria-label="Report"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="income">Income Statement</SelectItem><SelectItem value="balanceSheet">Balance Sheet</SelectItem></SelectContent></Select></div>
      <div className="min-w-0"><label className="mb-2 block text-xs font-medium text-muted-foreground">Reporting Period</label><Select value={effectivePeriod} onValueChange={v => setPeriod(v as ReportPeriod)}><SelectTrigger aria-label="Reporting Period"><SelectValue /></SelectTrigger><SelectContent>{periods.map(p=><SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent></Select></div>
      <div className="min-w-0"><label className="mb-2 block text-xs font-medium text-muted-foreground">Scenario</label><Select value={scenario} onValueChange={v => { if(v==='unadjusted'||v==='proposed'||v==='approved')setScenario(v); }}><SelectTrigger aria-label="Scenario"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(draftLabels).map(([key,label])=><SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></div>
    </div>
    <div className="grid grid-cols-1 gap-4 border-y border-border py-4 sm:grid-cols-3">
      <Metric label="Generation status" value={draft.errors.length ? 'Calculation errors' : draft.reconciliationDifference !== 0 ? 'Draft — unreconciled' : draft.warnings.length ? 'Draft — review required' : 'Draft generated'} />
      <Metric label={`Adjustments applied · ${draft.appliedEntryIds.length} entries`} value={formatMoney(draft.adjustmentTotal, statement.currency)} />
      <Metric label="Net income adjustment impact" value={formatMoney(draft.netIncomeImpact, statement.currency)} />
    </div>
    {draft.errors.length === 0 && <StatementTable statement={statement} companyName={session.companyName} />}
    <ReportConfigurationControls key={session.updatedAt} session={session} />
    <section className="space-y-3 border-t border-border pt-5" aria-label="Review notes"><h3 className="text-sm font-semibold text-foreground">Review &amp; Reconciliation</h3><p className="text-sm text-muted-foreground">DRAFT — For Accountant Review · {draftLabels[scenario]} · Finalization restricted pending mandatory accounting checks.</p>{statementType === 'balanceSheet' && <p className={`text-sm font-medium ${draft.errors.length || draft.reconciliationDifference !== 0 ? 'text-destructive' : 'text-success'}`}>{draft.errors.length ? 'Reconciliation unavailable — source balances require correction.' : `Reconciliation difference: ${formatMoney(draft.reconciliationDifference)}${draft.reconciliationDifference === 0 ? ' · Arithmetic reconciles; accountant review still required.' : ' · Unreconciled'}`}</p>}</section>
    {exportError && <p role="alert" className="text-sm text-destructive">{exportError}</p>}
    {draft.errors.length > 0 && <section className="space-y-3 border-l-2 border-destructive pl-4" aria-label="Calculation errors"><h3 className="font-semibold text-destructive">Account-level calculation errors</h3>{draft.errors.map((error, i) => <div key={i} className="text-sm"><p className="font-medium text-foreground">Account {error.accountId} · Type: {error.accountType}{error.entryId ? ` · Entry ${error.entryId}` : ''}</p><p className="text-muted-foreground">{error.reason}</p></div>)}</section>}
    {([['Accounting Review Items', draft.reviewItems], ['Reconciliation Exceptions', draft.reconciliationExceptions], ['Technical / Data Quality Warnings', draft.dataWarnings]] as const).map(([title, items]) => items.length > 0 && <details key={title} className="border-b border-border pb-4" open><summary className="cursor-pointer text-sm font-medium text-foreground">{title} ({items.length})</summary><ul className="mt-3 space-y-2 text-sm text-muted-foreground">{items.map((warning, i) => <li key={i} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" /><span>{warning}</span></li>)}</ul></details>)}

  </div>;
}
function Metric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-words text-lg font-semibold text-foreground num">{value}</p></div>;
}
function reportAmount(value: number | undefined): string {
  if (value === undefined) return 'Data unavailable';
  if (value === 0) return '—';
  const amount = Math.abs(value / 100).toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2});
  return value < 0 ? `(${amount})` : amount;
}
function percentage(value: number | undefined): string {
  if (value === undefined) return '—';
  return value < 0 ? `(${Math.abs(value*100).toFixed(1)}%)` : `${(value*100).toFixed(1)}%`;
}
function StatementTable({ statement, companyName }: { statement: FinancialStatement; companyName: string }) {
  const prior = !!statement.priorColumnLabel;
  const income = statement.type !== 'balance_sheet';
  const columns = income ? prior ? 5 : 3 : prior ? 3 : 2;
  const row = (line:FinancialStatement['sections'][number]['lines'][number], total=false) => <tr key={line.label} className={total ? 'report-subtotal' : 'report-account'}><td className={total ? 'font-bold' : 'pl-5'}>{line.label}</td><td className={line.isTotal ? 'report-final' : total ? 'report-rule' : ''}>{reportAmount(line.unavailable ? undefined : line.amount)}</td>{income && <td className={line.isTotal ? 'report-final' : total ? 'report-rule' : ''}>{percentage(line.percentOfRevenue)}</td>}{prior && <><td className={line.isTotal ? 'report-final' : total ? 'report-rule' : ''}>{reportAmount(line.priorYearAmount)}</td>{income && <td className={line.isTotal ? 'report-final' : total ? 'report-rule' : ''}>{percentage(line.priorYearPercentOfRevenue)}</td>}</>}</tr>;
  return <section className="financial-report" aria-label="Generated statement">
    <header className="mb-7 text-center"><h3 className="text-lg font-bold">{companyName}</h3><p className="text-lg font-bold">{statement.reportTitle}</p><p className="font-bold">{statement.reportingPeriod}</p><p className="mt-3 font-sans text-xs text-muted-foreground">DRAFT — For Accountant Review · {statement.currency}</p></header>
    <div className="overflow-x-auto"><table className="report-table"><thead><tr><th aria-label="Account" /><th>{statement.currentColumnLabel}</th>{income && <th>% of Revenue</th>}{prior && <><th>{statement.priorColumnLabel}</th>{income && <th>% of Revenue</th>}</>}</tr></thead><tbody>{statement.sections.map((section,index)=><ReportSection key={index} title={section.title} columns={columns}>{section.lines.map(line=>row(line))}{section.subtotal && row(section.subtotal,true)}</ReportSection>)}</tbody></table></div>
  </section>;
}
function ReportSection({title,columns,children}:{title:string;columns:number;children:React.ReactNode}) {
  return <>{title && <tr className="report-section"><th colSpan={columns}>{title}</th></tr>}{children}</>;
}
