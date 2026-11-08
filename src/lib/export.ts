import type { JournalEntry, FinancialStatement } from './types';
import { centsToDollars } from './money';

function csvEscape(value: string | number): string {
  const s = String(value);
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Export journal entries to a CSV string. */
export function journalEntriesToCSV(entries: JournalEntry[]): string {
  const header = [
    'Entry Number',
    'Date',
    'Description',
    'Status',
    'Supporting Document',
    'Account Number',
    'Account Name',
    'Debit',
    'Credit',
    'Source Reference',
    'AI Explanation',
    'Net Income Impact',
  ];
  const rows: string[] = [];
  rows.push(header.map(csvEscape).join(','));
  for (const e of entries) {
    if (e.lines.length === 0) {
      rows.push(
        [
          e.entryNumber,
          e.date,
          e.description,
          e.status,
          e.supportingDocument ?? '',
          '',
          '',
          '',
          '',
          '',
          e.aiExplanation ?? '',
          centsToDollars(e.netIncomeImpact).toFixed(2),
        ]
          .map(csvEscape)
          .join(','),
      );
      continue;
    }
    for (const line of e.lines) {
      const sourceRef = line.sourceReference
        ? formatSourceRef(line.sourceReference)
        : line.isAssumption
          ? 'ASSUMPTION — requires review'
          : '';
      rows.push(
        [
          e.entryNumber,
          e.date,
          e.description,
          e.status,
          e.supportingDocument ?? '',
          line.accountNumber,
          line.accountName,
          line.debit ? centsToDollars(line.debit).toFixed(2) : '',
          line.credit ? centsToDollars(line.credit).toFixed(2) : '',
          sourceRef,
          e.aiExplanation ?? '',
          centsToDollars(e.netIncomeImpact).toFixed(2),
        ]
          .map(csvEscape)
          .join(','),
      );
    }
  }
  return rows.join('\n');
}

function formatSourceRef(ref: JournalEntry['lines'][number]['sourceReference']): string {
  if (!ref) return '';
  const parts: string[] = [];
  if (ref.documentLabel) parts.push(ref.documentLabel);
  if (ref.worksheet) parts.push(ref.worksheet);
  if (ref.cellRange) parts.push(ref.cellRange);
  if (ref.page) parts.push(`p.${ref.page}`);
  if (ref.extractedValue) parts.push(`= ${ref.extractedValue}`);
  if (ref.note) parts.push(ref.note);
  return parts.join(' | ');
}

/** Trigger a browser download of text content. */
export function downloadFile(
  filename: string,
  content: string,
  mimeType = 'text/plain',
): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  downloadBlob(blob, filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Convert a financial statement to a print-friendly HTML string. */
export function statementToHTML(
  statement: FinancialStatement,
  companyName: string,
  currency = statement.currency ?? 'USD',
): string {
  const escape = (value: string) => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] ?? c));
  const fmt = (amount:number|undefined) => amount === undefined ? 'Data unavailable' : amount === 0 ? '—' : `${amount < 0 ? '(' : ''}${Math.abs(amount/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}${amount < 0 ? ')' : ''}`;
  const pct = (value:number|undefined) => value === undefined ? '—' : `${value < 0 ? '(' : ''}${Math.abs(value*100).toFixed(1)}%${value < 0 ? ')' : ''}`;
  const income = statement.type !== 'balance_sheet'; const prior = !!statement.priorColumnLabel;
  const columns = income ? prior ? 5 : 3 : prior ? 3 : 2;
  const lineHTML = (line: FinancialStatement['sections'][number]['lines'][number], subtotal=false) => `<tr class="${line.isTotal ? 'total' : subtotal ? 'subtotal' : 'account'}"><td>${escape(line.label)}</td><td>${line.unavailable ? 'Data unavailable' : fmt(line.amount)}</td>${income ? `<td>${pct(line.percentOfRevenue)}</td>` : ''}${prior ? `<td>${fmt(line.priorYearAmount)}</td>${income ? `<td>${pct(line.priorYearPercentOfRevenue)}</td>` : ''}` : ''}</tr>`;
  const rows = statement.sections.map(section => `<tbody>${section.title ? `<tr class="section"><th colspan="${columns}">${escape(section.title)}</th></tr>` : ''}${section.lines.map(line=>lineHTML(line)).join('')}${section.subtotal ? lineHTML(section.subtotal,true) : ''}</tbody>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escape(statement.periodLabel)}</title><style>
  :root{--report-paper:#fff;--report-ink:#111;--report-rule:#555;--report-note:#555;}
  @page{size:A4;margin:18mm 15mm;@bottom-center{content:"Page " counter(page) " of " counter(pages);font:10px Arial,sans-serif;}}*{box-sizing:border-box;}body{background:var(--report-paper);color:var(--report-ink);font-family:"Times New Roman",serif;max-width:850px;margin:24px auto;}header{text-align:center;margin-bottom:24px;}h1,h2,p{margin:3px 0;}h1,h2{font-size:16px;}header p{font-size:14px;font-weight:bold;}.draft{font:10px Arial,sans-serif;color:var(--report-note);margin-top:10px;}table{width:100%;border-collapse:collapse;font-size:12px;}th,td{padding:4px 6px;}thead{display:table-header-group;}thead th{border-bottom:1px solid var(--report-rule);}th:first-child,td:first-child{text-align:left;}td:not(:first-child),th:not(:first-child){text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;}.account td:first-child{padding-left:18px;}.section th{padding-top:10px;}.subtotal td{font-weight:bold;}.subtotal td:not(:first-child){border-top:1px solid var(--report-rule);}.total td{font-weight:bold;}.total td:not(:first-child){border-top:1px solid var(--report-rule);border-bottom:3px double var(--report-rule);}tr{break-inside:avoid;}tbody{break-inside:avoid;}header{break-after:avoid;}.section{break-after:avoid;}.subtotal,.total{break-before:avoid;}.notes{margin-top:24px;font:11px Arial,sans-serif;color:var(--report-note);}li{margin-bottom:5px;overflow-wrap:anywhere;}.appendix{break-before:page;}@media print{body{margin:0;max-width:none;}*{print-color-adjust:exact;-webkit-print-color-adjust:exact;}}
  </style></head><body><header><h1>${escape(companyName)}</h1><h2>${escape(statement.reportTitle ?? 'Financial Statement')}</h2><p>${escape(statement.reportingPeriod ?? statement.periodLabel)}</p><p class="draft">DRAFT — For Accountant Review · ${escape(currency)} · ${escape(statement.scenarioLabel ?? "")}</p></header><table><thead><tr><th></th><th>${escape(statement.currentColumnLabel ?? 'Current Period')}</th>${income ? '<th>% of Revenue</th>' : ''}${prior ? `<th>${escape(statement.priorColumnLabel ?? '')}</th>${income ? '<th>% of Revenue</th>' : ''}` : ''}</tr></thead>${rows}</table><section class="notes${statement.warnings.length > 8 ? " appendix" : ""}"><strong>${statement.warnings.length > 8 ? "Appendix — Review Notes" : "Review Notes"}</strong><ul>${statement.warnings.map(w=>`<li>${escape(w)}</li>`).join('')}</ul></section></body></html>`;
}

/** Open a print-friendly window for a statement. */
export function printStatement(
  statement: FinancialStatement,
  companyName: string,
  currency = statement.currency ?? 'USD',
): void {
  const html = statementToHTML(statement, companyName, currency);
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 400);
}
