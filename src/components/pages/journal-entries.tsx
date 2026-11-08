
import React, { useMemo, useState } from 'react';
import { approvalBlockers } from '@/lib/normalize';
import {
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  Eye,
  Sparkles,
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileText,
  Save,
  CornerDownLeft,
} from 'lucide-react';
import { useSession } from '@/components/session-provider';
import { EmptyState } from '@/components/empty-state';
import { EntryStatusBadge } from '@/components/status-badges';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Card,
  CardContent,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { formatMoney, formatNumber, dollarsToCents } from '@/lib/money';
import {
  entryDebitTotal,
  entryCreditTotal,
  isEntryBalanced,
  computeNetIncomeImpact,
} from '@/lib/accounting';
import { downloadFile, journalEntriesToCSV } from '@/lib/export';
import type {
  JournalEntry,
  JournalEntryLine,
  JournalEntryStatus,
  SourceReference,
  TrialBalanceAccount,
} from '@/lib/types';

function newLineId() {
  return crypto.randomUUID();
}

function sourceRefLabel(ref?: SourceReference): string {
  if (!ref) return '';
  const parts: string[] = [];
  if (ref.documentLabel) parts.push(ref.documentLabel);
  if (ref.worksheet) parts.push(ref.worksheet);
  if (ref.cellRange) parts.push(ref.cellRange);
  if (ref.page) parts.push(`p.${ref.page}`);
  return parts.join(' · ');
}

function SummaryCard({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'success' | 'warning' | 'danger' | 'info';
}) {
  const toneCls = {
    default: 'text-foreground',
    success: 'text-emerald-600',
    warning: 'text-amber-600',
    danger: 'text-red-600',
    info: 'text-blue-600',
  };
  return (
    <Card>
      <CardContent className="p-4">
        <p className={cn('text-lg font-semibold tabular-nums', toneCls[tone])}>
          {value}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">{label}</p>
      </CardContent>
    </Card>
  );
}

export function JournalEntriesTab({ session }: { session: import('@/lib/types').CloseSession }) {
  const { updateJournalEntry, addJournalEntry, deleteJournalEntry, setJournalEntryStatus } = useSession();
  const [filter, setFilter] = useState<'all' | JournalEntryStatus>('all');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editingEntry, setEditingEntry] = useState<JournalEntry | null>(null);
  const [viewingEntry, setViewingEntry] = useState<JournalEntry | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);

  const accounts = session.result?.trialBalanceAccounts ?? [];
  const allEntries = session.result?.proposedJournalEntries ?? [];

  const filtered = useMemo(
    () =>
      filter === 'all'
        ? allEntries
        : allEntries.filter((e) => e.status === filter),
    [allEntries, filter],
  );

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!session.result || allEntries.length === 0) {
    return (
      <div className="space-y-6">
        <EmptyState
          icon={BookOpen}
          title="No journal entries yet"
          description="The AI analysis did not return any proposed adjusting entries, or no entries have been added manually."
          action={
            <Button onClick={() => setIsAddOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Add Entry Manually
            </Button>
          }
        />
        <AddEntryDialog
          open={isAddOpen}
          onOpenChange={setIsAddOpen}
          accounts={accounts}
          sessionId={session.id}
          entryNumber={`JE-${String(allEntries.length + 1).padStart(3, '0')}`}
          onAdd={(entry) => addJournalEntry(session.id, entry)}
        />
      </div>
    );
  }

  // Summary stats
  const approved = allEntries.filter((e) => e.status === 'Approved');
  const pending = allEntries.filter(
    (e) => e.status === 'Proposed' || e.status === 'Needs Review',
  );
  const unbalanced = allEntries.filter((e) => !isEntryBalanced(e));
  const totalProposedAdjustments = allEntries.reduce(
    (sum, e) => sum + entryDebitTotal(e),
    0,
  );
  const flaggedItems = session.result?.flaggedItems ?? [];
  const netIncomeImpact = approved.reduce(
    (sum, e) => sum + e.netIncomeImpact,
    0,
  );

  const handleExport = () => {
    downloadFile(
      `journal-entries-${session.accountingPeriod.replace(/\s+/g, '-').toLowerCase()}.csv`,
      journalEntriesToCSV(allEntries),
      'text/csv',
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            Adjusting Journal Entries
          </h2>
          <p className="text-sm text-muted-foreground">
            {session.companyName} · {session.accountingPeriod}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={handleExport}>
            <FileText className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
          <Button onClick={() => setIsAddOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Add Entry
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <SummaryCard
          label="Total Proposed"
          value={String(allEntries.length)}
        />
        <SummaryCard
          label="Total Proposed Adjustments"
          value={formatMoney(totalProposedAdjustments, 'USD')}
        />
        <SummaryCard
          label="Approved"
          value={String(approved.length)}
          tone="success"
        />
        <SummaryCard
          label="Pending"
          value={String(pending.length)}
          tone="info"
        />
        <SummaryCard
          label="Net Income Impact (Approved)"
          value={formatMoney(netIncomeImpact, 'USD')}
          tone={netIncomeImpact >= 0 ? 'success' : 'danger'}
        />
        <SummaryCard
          label="Unbalanced Entries"
          value={String(unbalanced.length)}
          tone={unbalanced.length > 0 ? 'danger' : 'default'}
        />
      </div>

      {unbalanced.length > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="h-4 w-4" />
          {unbalanced.length} entr{unbalanced.length === 1 ? 'y is' : 'ies are'} unbalanced and cannot be approved until debits equal credits.
        </div>
      )}

      {/* Filter */}
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">Filter:</span>
        {(['all', 'Proposed', 'Needs Review', 'Approved', 'Rejected'] as const).map((f) => (
          <Button
            key={f}
            variant={filter === f ? 'default' : 'outline'}
            size="sm"
            onClick={() => setFilter(f)}
          >
            {f === 'all' ? 'All' : f}
          </Button>
        ))}
      </div>

      {/* Entries */}
      <div className="space-y-3">
        {filtered.map((entry) => {
          const isOpen = expanded.has(entry.id);
          const balanced = isEntryBalanced(entry);
          const blockers = approvalBlockers(entry, flaggedItems, session.result?.proposedJournalEntries ?? []);
          const niDisplay = entry.proposedNetIncomeEffect ?? entry.netIncomeImpact;
          return (
            <Card key={entry.id} className={cn('overflow-hidden', !balanced && 'border-red-200')}>
              <div
                className="flex cursor-pointer items-center gap-3 p-4 transition-colors hover:bg-muted/20"
                onClick={() => toggleExpand(entry.id)}
              >
                <button className="rounded p-1 text-muted-foreground hover:bg-muted">
                  {isOpen ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">
                      {entry.entryNumber}
                    </span>
                    <span className="text-xs text-muted-foreground">{entry.date}</span>
                    <EntryStatusBadge status={entry.status} />
                    {blockers.length > 0 && entry.status !== 'Approved' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                        <AlertTriangle className="h-3 w-3" /> Approval blocked
                      </span>
                    )}
                    {!balanced && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">
                        <AlertTriangle className="h-3 w-3" /> Unbalanced
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-sm font-medium text-foreground">
                    {entry.description || '(no description)'}
                  </p>
                </div>
                <div className="hidden text-right sm:block">
                  <p className="text-xs text-muted-foreground">Debit / Credit</p>
                  <p className="num text-sm font-medium">
                    {formatNumber(entryDebitTotal(entry))} / {formatNumber(entryCreditTotal(entry))}
                  </p>
                </div>
                <div className="hidden text-right md:block">
                  <p className="text-xs text-muted-foreground">NI Impact</p>
                  <p className={cn('num text-sm font-medium', niDisplay >= 0 ? 'text-emerald-600' : 'text-red-600')}>
                    {formatMoney(niDisplay)}
                  </p>
                </div>
              </div>

              {isOpen && (
                <div className="border-t border-border bg-muted/20">
                  {/* AI explanation */}
                  {entry.aiExplanation && (
                    <div className="flex items-start gap-2 px-4 py-3 text-sm">
                      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" />
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          AI Rationale
                        </p>
                        <p className="mt-0.5 text-foreground">{entry.aiExplanation}</p>
                      </div>
                    </div>
                  )}

                  {/* Lines table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                          <th className="px-4 py-2 font-medium">Account #</th>
                          <th className="px-4 py-2 font-medium">Account Name</th>
                          <th className="px-4 py-2 text-right font-medium">Debit</th>
                          <th className="px-4 py-2 text-right font-medium">Credit</th>
                          <th className="px-4 py-2 font-medium">Source Reference</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {entry.lines.map((line) => (
                          <tr key={line.id} className="bg-card">
                            <td className="px-4 py-2 font-mono text-xs">
                              {line.accountNumber}
                            </td>
                            <td className="px-4 py-2">{line.accountName}</td>
                            <td className="px-4 py-2 text-right num">
                              {line.debit ? formatNumber(line.debit) : ''}
                            </td>
                            <td className="px-4 py-2 text-right num">
                              {line.credit ? formatNumber(line.credit) : ''}
                            </td>
                            <td className="px-4 py-2 text-xs text-muted-foreground">
                              {sourceRefLabel(line.sourceReference) ||
                                (line.isAssumption ? (
                                  <span className="italic text-amber-600">
                                    Assumption — requires review
                                  </span>
                                ) : (
                                  <span className="italic">—</span>
                                ))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-border font-medium">
                          <td colSpan={2} className="px-4 py-2 text-right">
                            Totals
                          </td>
                          <td className="px-4 py-2 text-right num">
                            {formatNumber(entryDebitTotal(entry))}
                          </td>
                          <td className="px-4 py-2 text-right num">
                            {formatNumber(entryCreditTotal(entry))}
                          </td>
                          <td className="px-4 py-2" />
                        </tr>
                        {!balanced && (
                          <tr className="bg-red-50 text-red-700">
                            <td colSpan={2} className="px-4 py-1.5 text-right text-xs">
                              Difference
                            </td>
                            <td colSpan={3} className="px-4 py-1.5 text-xs num">
                              {formatNumber(entryDebitTotal(entry) - entryCreditTotal(entry))}
                            </td>
                          </tr>
                        )}
                      </tfoot>
                    </table>
                  </div>

                  {blockers.length > 0 && entry.status !== 'Approved' && (
                    <div className="border-t border-border bg-amber-50 px-4 py-3 text-sm text-amber-900">
                      <p className="font-medium">Cannot approve until resolved:</p>
                      <ul className="mt-1 list-disc pl-5">
                        {blockers.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
                    <Button size="sm" variant="outline" onClick={() => setViewingEntry(entry)}>
                      <Eye className="mr-1.5 h-3.5 w-3.5" />
                      View Evidence
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingEntry(entry)}
                      disabled={entry.status === 'Approved'}
                    >
                      <Pencil className="mr-1.5 h-3.5 w-3.5" />
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => setJournalEntryStatus(session.id, entry.id, 'Approved')}
                      disabled={!balanced || blockers.length > 0 || entry.status === 'Approved'}
                    >
                      <Check className="mr-1.5 h-3.5 w-3.5" />
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setJournalEntryStatus(session.id, entry.id, 'Rejected')}
                      disabled={entry.status === 'Rejected'}
                    >
                      <X className="mr-1.5 h-3.5 w-3.5" />
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setJournalEntryStatus(session.id, entry.id, 'Needs Review')}
                    >
                      Mark Needs Review
                    </Button>
                    {(entry.isManual || entry.status === 'Proposed' || entry.status === 'Needs Review') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-auto text-red-600 hover:bg-red-50 hover:text-red-700"
                        onClick={() => deleteJournalEntry(session.id, entry.id)}
                      >
                        <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                        Delete
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {/* Edit dialog */}
      <EditEntryDialog
        entry={editingEntry}
        accounts={accounts}
        onOpenChange={(open) => !open && setEditingEntry(null)}
        onSave={(updated) => {
          updateJournalEntry(session.id, updated.id, updated);
          setEditingEntry(null);
        }}
      />

      {/* Evidence viewer */}
      <EvidenceSheet
        entry={viewingEntry}
        onOpenChange={(open) => !open && setViewingEntry(null)}
      />

      {/* Add dialog */}
      <AddEntryDialog
        open={isAddOpen}
        onOpenChange={setIsAddOpen}
        accounts={accounts}
        sessionId={session.id}
        entryNumber={`JE-${String(allEntries.length + 1).padStart(3, '0')}`}
        onAdd={(entry) => addJournalEntry(session.id, entry)}
      />
    </div>
  );
}

// Edit entry dialog
function EditEntryDialog({
  entry,
  accounts,
  onOpenChange,
  onSave,
}: {
  entry: JournalEntry | null;
  accounts: TrialBalanceAccount[];
  onOpenChange: (open: boolean) => void;
  onSave: (entry: JournalEntry) => void;
}) {
  const [draft, setDraft] = useState<JournalEntry | null>(entry);

  React.useEffect(() => {
    if (entry) setDraft(JSON.parse(JSON.stringify(entry)));
  }, [entry]);

  if (!entry || !draft) return null;

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const balanced = isEntryBalanced(draft);

  const updateLine = (lineId: string, updates: Partial<JournalEntryLine>) => {
    setDraft((d) => {
      if (!d) return d;
      return {
        ...d,
        lines: d.lines.map((l) => {
          if (l.id !== lineId) return l;
          const merged = { ...l, ...updates };
          // Ensure only debit OR credit is set.
          if (updates.debit !== undefined && updates.debit > 0) merged.credit = 0;
          if (updates.credit !== undefined && updates.credit > 0) merged.debit = 0;
          return merged;
        }),
      };
    });
  };

  const changeAccount = (lineId: string, accountId: string) => {
    const acct = accountMap.get(accountId);
    if (!acct) return;
    updateLine(lineId, {
      accountId,
      accountNumber: acct.accountNumber,
      accountName: acct.accountName,
    });
  };

  const addLine = () => {
    const acct = accounts[0];
    if (!acct) return;
    const newLine: JournalEntryLine = {
      id: newLineId(),
      accountId: acct.id,
      accountNumber: acct.accountNumber,
      accountName: acct.accountName,
      debit: 0,
      credit: 0,
    };
    setDraft((d) => (d ? { ...d, lines: [...d.lines, newLine] } : d));
  };

  const removeLine = (lineId: string) => {
    setDraft((d) =>
      d ? { ...d, lines: d.lines.filter((l) => l.id !== lineId) } : d,
    );
  };

  const handleSave = () => {
    if (!draft.description.trim()) return;
    const updated: JournalEntry = {
      ...draft,
      netIncomeImpact: computeNetIncomeImpact(draft, accounts),
      updatedAt: new Date().toISOString(),
    };
    onSave(updated);
  };

  return (
    <Dialog open={!!entry} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Edit Journal Entry — {draft.entryNumber}</DialogTitle>
          <DialogDescription>
            Adjust account lines, amounts, and references. Debits must equal credits to approve.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Date</Label>
              <Input
                type="date"
                value={draft.date}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>AI Explanation / Notes</Label>
            <Textarea
              rows={2}
              value={draft.aiExplanation ?? ''}
              onChange={(e) => setDraft({ ...draft, aiExplanation: e.target.value })}
            />
          </div>

          <div className="rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Account</th>
                  <th className="px-3 py-2 text-right font-medium">Debit</th>
                  <th className="px-3 py-2 text-right font-medium">Credit</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {draft.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="px-3 py-2">
                      <Select
                        value={line.accountId}
                        onValueChange={(v) => changeAccount(line.id, v)}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {accounts.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.accountNumber} — {a.accountName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        className="text-right num"
                        value={line.debit ? (line.debit / 100).toFixed(2) : ''}
                        onChange={(e) => {
                          const v = dollarsToCents(e.target.value || '0');
                          updateLine(line.id, { debit: Math.max(0, v), credit: 0 });
                        }}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        className="text-right num"
                        value={line.credit ? (line.credit / 100).toFixed(2) : ''}
                        onChange={(e) => {
                          const v = dollarsToCents(e.target.value || '0');
                          updateLine(line.id, { credit: Math.max(0, v), debit: 0 });
                        }}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <button
                        onClick={() => removeLine(line.id)}
                        className="rounded p-1 text-muted-foreground hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t bg-muted/30 font-medium">
                  <td className="px-3 py-2 text-right">Totals</td>
                  <td className="px-3 py-2 text-right num">{formatNumber(entryDebitTotal(draft))}</td>
                  <td className="px-3 py-2 text-right num">{formatNumber(entryCreditTotal(draft))}</td>
                  <td />
                </tr>
                <tr className={balanced ? 'text-emerald-700' : 'text-red-700'}>
                  <td className="px-3 py-1.5 text-right text-xs">Difference</td>
                  <td colSpan={3} className="px-3 py-1.5 text-xs num">
                    {formatNumber(entryDebitTotal(draft) - entryCreditTotal(draft))}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <Button variant="outline" size="sm" onClick={addLine}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add Line
          </Button>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={!draft.description.trim() || !balanced}>
            <Save className="mr-2 h-4 w-4" />
            Save Changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Evidence viewer sheet
function EvidenceSheet({
  entry,
  onOpenChange,
}: {
  entry: JournalEntry | null;
  onOpenChange: (open: boolean) => void;
}) {
  if (!entry) return null;
  const lines = entry.lines.filter((l) => l.sourceReference);
  return (
    <Sheet open={!!entry} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Supporting Evidence — {entry.entryNumber}</SheetTitle>
          <SheetDescription>
            {entry.description}
          </SheetDescription>
        </SheetHeader>
        <ScrollArea className="mt-4 h-[calc(100vh-8rem)]">
          <div className="space-y-4 pr-2">
            {entry.supportingDocument && (
              <div className="rounded-md border border-border bg-muted/30 p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Supporting Document
                </p>
                <p className="mt-1 text-sm">{entry.supportingDocument}</p>
              </div>
            )}
            {entry.aiExplanation && (
              <div className="rounded-md border border-blue-200 bg-blue-50/40 p-3">
                <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-blue-700">
                  <Sparkles className="h-3.5 w-3.5" /> AI Rationale
                </p>
                <p className="mt-1 text-sm text-foreground">{entry.aiExplanation}</p>
              </div>
            )}
            {lines.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No specific source references are attached to the lines of this entry.
              </p>
            ) : (
              <div className="space-y-3">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Line References
                </p>
                {lines.map((l) => (
                  <div key={l.id} className="rounded-md border border-border p-3 text-sm">
                    <p className="font-medium">{l.accountName}</p>
                    <p className="num text-muted-foreground">
                      {l.debit ? `Dr ${formatNumber(l.debit)}` : `Cr ${formatNumber(l.credit)}`}
                    </p>
                    {l.sourceReference && (
                      <dl className="mt-2 space-y-1 text-xs">
                        {l.sourceReference.documentLabel && (
                          <div className="flex gap-2">
                            <dt className="text-muted-foreground">Document:</dt>
                            <dd>{l.sourceReference.documentLabel}</dd>
                          </div>
                        )}
                        {l.sourceReference.worksheet && (
                          <div className="flex gap-2">
                            <dt className="text-muted-foreground">Worksheet:</dt>
                            <dd>{l.sourceReference.worksheet}</dd>
                          </div>
                        )}
                        {l.sourceReference.cellRange && (
                          <div className="flex gap-2">
                            <dt className="text-muted-foreground">Cell:</dt>
                            <dd className="font-mono">{l.sourceReference.cellRange}</dd>
                          </div>
                        )}
                        {l.sourceReference.page && (
                          <div className="flex gap-2">
                            <dt className="text-muted-foreground">Page:</dt>
                            <dd>{l.sourceReference.page}</dd>
                          </div>
                        )}
                        {l.sourceReference.extractedValue && (
                          <div className="flex gap-2">
                            <dt className="text-muted-foreground">Value:</dt>
                            <dd>{l.sourceReference.extractedValue}</dd>
                          </div>
                        )}
                        {l.sourceReference.note && (
                          <div className="flex gap-2">
                            <dt className="text-muted-foreground">Note:</dt>
                            <dd>{l.sourceReference.note}</dd>
                          </div>
                        )}
                      </dl>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
              To view the original uploaded file, open the source document from the
              Financial Statements or Settings page.
            </div>
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}

// Add entry dialog
function AddEntryDialog({
  open,
  onOpenChange,
  accounts,
  sessionId,
  entryNumber,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: TrialBalanceAccount[];
  sessionId: string;
  entryNumber: string;
  onAdd: (entry: JournalEntry) => void;
}) {
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [lines, setLines] = useState<JournalEntryLine[]>([]);

  React.useEffect(() => {
    if (open) {
      setDescription('');
      setDate(new Date().toISOString().slice(0, 10));
      const first = accounts[0];
      setLines(
        first
          ? [
              {
                id: newLineId(),
                accountId: first.id,
                accountNumber: first.accountNumber,
                accountName: first.accountName,
                debit: 0,
                credit: 0,
              },
              {
                id: newLineId(),
                accountId: first.id,
                accountNumber: first.accountNumber,
                accountName: first.accountName,
                debit: 0,
                credit: 0,
              },
            ]
          : [],
      );
    }
  }, [open, accounts]);

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const draft: JournalEntry = {
    id: crypto.randomUUID(),
    closeSessionId: sessionId,
    entryNumber,
    date,
    description,
    status: 'Proposed',
    netIncomeImpact: 0,
    lines,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isManual: true,
  };
  const balanced = isEntryBalanced(draft);

  const updateLine = (lineId: string, updates: Partial<JournalEntryLine>) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const merged = { ...l, ...updates };
        if (updates.debit !== undefined && updates.debit > 0) merged.credit = 0;
        if (updates.credit !== undefined && updates.credit > 0) merged.debit = 0;
        return merged;
      }),
    );
  };

  const changeAccount = (lineId: string, accountId: string) => {
    const acct = accountMap.get(accountId);
    if (!acct) return;
    updateLine(lineId, {
      accountId,
      accountNumber: acct.accountNumber,
      accountName: acct.accountName,
    });
  };

  const addLine = () => {
    const acct = accounts[0];
    if (!acct) return;
    setLines((prev) => [
      ...prev,
      {
        id: newLineId(),
        accountId: acct.id,
        accountNumber: acct.accountNumber,
        accountName: acct.accountName,
        debit: 0,
        credit: 0,
      },
    ]);
  };

  const removeLine = (lineId: string) => {
    setLines((prev) => prev.filter((l) => l.id !== lineId));
  };

  const handleAdd = () => {
    if (!description.trim() || !balanced) return;
    const entry: JournalEntry = {
      ...draft,
      netIncomeImpact: computeNetIncomeImpact(draft, accounts),
    };
    onAdd(entry);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Add Manual Journal Entry</DialogTitle>
          <DialogDescription>
            Create a new adjusting entry. Use only accounts from the trial balance.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Accrue September payroll"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Date</Label>
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
          <div className="rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Account</th>
                  <th className="px-3 py-2 text-right font-medium">Debit</th>
                  <th className="px-3 py-2 text-right font-medium">Credit</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lines.map((line) => (
                  <tr key={line.id}>
                    <td className="px-3 py-2">
                      <Select
                        value={line.accountId}
                        onValueChange={(v) => changeAccount(line.id, v)}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {accounts.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.accountNumber} — {a.accountName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        className="text-right num"
                        value={line.debit ? (line.debit / 100).toFixed(2) : ''}
                        onChange={(e) => {
                          const v = dollarsToCents(e.target.value || '0');
                          updateLine(line.id, { debit: Math.max(0, v), credit: 0 });
                        }}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        className="text-right num"
                        value={line.credit ? (line.credit / 100).toFixed(2) : ''}
                        onChange={(e) => {
                          const v = dollarsToCents(e.target.value || '0');
                          updateLine(line.id, { credit: Math.max(0, v), debit: 0 });
                        }}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <button
                        onClick={() => removeLine(line.id)}
                        className="rounded p-1 text-muted-foreground hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t bg-muted/30 font-medium">
                  <td className="px-3 py-2 text-right">Totals</td>
                  <td className="px-3 py-2 text-right num">{formatNumber(entryDebitTotal(draft))}</td>
                  <td className="px-3 py-2 text-right num">{formatNumber(entryCreditTotal(draft))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <Button variant="outline" size="sm" onClick={addLine}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add Line
          </Button>
          {!balanced && (
            <p className="flex items-center gap-1.5 text-sm text-red-600">
              <AlertTriangle className="h-4 w-4" />
              Debits must equal credits before saving.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleAdd} disabled={!description.trim() || !balanced}>
            <CornerDownLeft className="mr-2 h-4 w-4" />
            Add Entry
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
