import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { $getSessionUser } from '@/lib/session';
import { saveReportConfiguration } from '@/lib/db';
import { useSession } from '@/components/session-provider';
import type { CloseSession, ReportAccountMapping } from '@/lib/types';

export function ReportConfigurationControls({ session }: { session: CloseSession }) {
  const { refreshSessions } = useSession();
  const [basis, setBasis] = useState(session.reportConfiguration?.basis ?? session.result?.trialBalancePeriodBasis ?? 'unconfirmed');
  const [mappings, setMappings] = useState<Record<string, ReportAccountMapping>>(session.reportConfiguration?.accountMappings ?? {});
  const [pending, setPending] = useState(false), [error, setError] = useState('');
  const save = async () => {
    setPending(true); setError('');
    try {
      const user = await $getSessionUser();
      if (!user) throw new Error('Your signed-in Lovable identity is required to confirm reporting policies.');
      await saveReportConfiguration(session.id, {basis:basis === 'monthly' || basis === 'ytd' ? basis : undefined, accountMappings:mappings, confirmedBy:user.userId, confirmedAt:new Date().toISOString()});
      await refreshSessions();
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save reporting policies.'); } finally { setPending(false); }
  };
  return <details className="border-b border-border pb-4"><summary className="cursor-pointer text-sm font-medium text-foreground">Reporting Policies &amp; Classifications</summary><div className="mt-4 space-y-4">
    <div className="max-w-sm"><label className="mb-2 block text-sm">Trial balance basis</label><Select value={basis} onValueChange={setBasis}><SelectTrigger aria-label="Trial balance basis"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="unconfirmed">Unconfirmed</SelectItem><SelectItem value="monthly">Monthly activity</SelectItem><SelectItem value="ytd">Year-to-date activity</SelectItem></SelectContent></Select></div>
    {(session.result?.trialBalanceAccounts ?? []).map(account => {
      const id = account.accountId || account.id, type = account.accountType.toLowerCase(), mapping = mappings[id] ?? {};
      const income = ['revenue','expense','contra_revenue','contra revenue'].includes(type);
      const equity = ['equity','contra_equity','contra equity'].includes(type);
      if (!income && !equity && !['asset','liability'].includes(type)) return null;
      const key: keyof ReportAccountMapping = income ? 'incomeGroup' : equity ? 'equityGroup' : 'balanceGroup';
      const options = income ? [['operating','Operating'],['other','Other Income/(Expenses)']] : equity ? [['capital','Capital and Contributions'],['retained','Retained Earnings'],['earnings','Current-Period Earnings']] : type === 'asset' ? [['current_asset','Current Assets'],['fixed_asset','Fixed Assets'],['other_asset','Other Assets']] : [['current_liability','Current Liabilities'],['long_term_liability','Long-Term Liabilities — maturity confirmed']];
      return <div key={id} className="grid items-center gap-2 sm:grid-cols-2"><span className="text-sm">{account.accountName}</span><Select value={mapping[key] ?? 'source'} onValueChange={value=>setMappings(previous=>({...previous,[id]:{...previous[id],[key]:value === 'source' ? undefined : value}}))}><SelectTrigger aria-label={`Classification for ${account.accountName}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="source">Source metadata / reporting rules</SelectItem>{options.map(([value,label])=><SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div>;
    })}
    <Button variant="outline" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Confirm & Save Reporting Policies'}</Button>
    {session.reportConfiguration && <p className="text-xs text-muted-foreground">Last confirmed: {new Date(session.reportConfiguration.confirmedAt).toLocaleString()}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div></details>;
}