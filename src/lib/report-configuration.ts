import type { CloseSession, ReportConfiguration, ReportAccountMapping } from './types';

export function applyReportConfiguration(session: CloseSession, configuration: ReportConfiguration): CloseSession {
  if (!configuration.confirmedBy || !configuration.confirmedAt || !session.result) throw new Error('Accountant identity and a completed session are required.');
  if (configuration.basis !== undefined && configuration.basis !== 'monthly' && configuration.basis !== 'ytd') throw new Error('Select monthly or year-to-date.');
  const ids = new Set(session.result.trialBalanceAccounts.map(a => a.accountId || a.id));
  for (const [id, mapping] of Object.entries(configuration.accountMappings ?? {})) {
    if (!ids.has(id)) throw new Error('The mapped account is not in this session.');
    const account=session.result.trialBalanceAccounts.find(a=>(a.accountId || a.id)===id);
    const type=account?.accountType.toLowerCase().replace(/[ -]+/g,'_');
    if (mapping.balanceGroup && !mapping.balanceGroup.endsWith(type === 'asset' ? 'asset' : type === 'liability' ? 'liability' : '(invalid)')) throw new Error('Classification must match the existing account type.');
    if (mapping.incomeGroup && !['revenue','expense','contra_revenue'].includes(type ?? '')) throw new Error('Only income accounts can have income classifications.');
    if (mapping.equityGroup && !['equity','contra_equity'].includes(type ?? '')) throw new Error('Only equity accounts can have equity classifications.');
    if (mapping.incomeGroup && !['operating','other'].includes(mapping.incomeGroup)) throw new Error('Invalid income classification.');
    if (mapping.balanceGroup && !['current_asset','fixed_asset','other_asset','current_liability','long_term_liability'].includes(mapping.balanceGroup)) throw new Error('Invalid balance classification.');
    if (mapping.equityGroup && !['capital','retained','earnings'].includes(mapping.equityGroup)) throw new Error('Invalid equity classification.');
  }
  const next = { ...session.reportConfiguration, ...configuration, accountMappings: {...session.reportConfiguration?.accountMappings, ...configuration.accountMappings} };
  return {...session, reportConfiguration:next, updatedAt:configuration.confirmedAt, editHistory:[{id:crypto.randomUUID(), timestamp:configuration.confirmedAt, action:'Confirm Report Configuration', target:session.id, details:JSON.stringify({previous:session.reportConfiguration ?? null, next}), user:configuration.confirmedBy}, ...session.editHistory]};
}

export function companyMappingKey(company: string): string { return company.trim().toLowerCase(); }
export function reportMapping(session: CloseSession, id: string, aliases: string[]): ReportAccountMapping | undefined {
  const maps = session.reportConfiguration?.accountMappings ?? {};
  const source = session.result?.reportFormat?.accountMappings ?? {};
  return [id,...aliases].map(key=>maps[key]).find(Boolean) ?? [id,...aliases].map(key=>source[key]).find(Boolean);
}