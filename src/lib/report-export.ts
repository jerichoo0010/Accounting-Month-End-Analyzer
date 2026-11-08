import type { FinancialStatement } from './types';
import { downloadBlob } from './export';

/** Browser-only Excel generation; numeric cells remain numeric, missing comparisons remain blank. */
export async function exportReportExcel(statement: FinancialStatement, company: string): Promise<void> {
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Draft Financial Statement');
  const income = statement.type !== 'balance_sheet';
  const prior = !!statement.priorColumnLabel;
  const count = income ? prior ? 5 : 3 : prior ? 3 : 2;
  sheet.columns = [{width:48}, ...Array.from({length:count-1},(_,i)=>({width:income && i%2 === 1 ? 18 : 23}))];
  for(const label of [company,statement.reportTitle ?? 'Financial Statement',statement.reportingPeriod ?? statement.periodLabel,`DRAFT — For Accountant Review · ${statement.currency ?? 'USD'} · ${statement.scenarioLabel ?? ''}`]) {
    const row=sheet.addRow([label]);sheet.mergeCells(row.number,1,row.number,count);
    row.getCell(1).alignment={horizontal:'center'};row.font={name:'Times New Roman',size:12,bold:true};
  }
  sheet.addRow([]);
  sheet.addRow(['',statement.currentColumnLabel ?? 'Current Period',...(income ? ['% of Revenue'] : []),...(prior ? [statement.priorColumnLabel,...(income ? ['% of Revenue'] : [])] : [])]).font={bold:true};
  const addLine=(line:FinancialStatement['sections'][number]['lines'][number],total=false)=>{
    const row=sheet.addRow([line.label,line.unavailable ? null : line.amount/100,...(income ? [line.percentOfRevenue ?? null] : []),...(prior ? [line.priorYearAmount === undefined ? null : line.priorYearAmount/100,...(income ? [line.priorYearPercentOfRevenue ?? null] : [])] : [])]);
    row.font={name:'Times New Roman',size:11,bold:total};
    for(let i=2;i<=count;i++) {const cell=row.getCell(i);cell.numFmt=income && (i===3 || i===5) ? '0.0%;(0.0%);"—"' : '#,##0.00;(#,##0.00);"—"';cell.alignment={horizontal:'right'};if(total)cell.border={top:{style:'thin'},bottom:line.isTotal ? {style:'double'} : undefined};}
  };
  for(const section of statement.sections){if(section.title)sheet.addRow([section.title]).font={bold:true};for(const line of section.lines)addLine(line);if(section.subtotal)addLine(section.subtotal,true);}
  sheet.addRow([]);for(const warning of statement.warnings) {const row=sheet.addRow([warning]);sheet.mergeCells(row.number,1,row.number,count);row.alignment={wrapText:true};}
  sheet.headerFooter={oddFooter:'Page &P of &N'};
  sheet.pageSetup={printTitlesRow:'1:7',margins:{left:0.6,right:0.6,top:0.7,bottom:0.7,header:0.3,footer:0.3},paperSize:9,orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:0};
  const buffer=await workbook.xlsx.writeBuffer();
  downloadBlob(new Blob([new Uint8Array(buffer)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),`${statement.id}-draft.xlsx`);
}