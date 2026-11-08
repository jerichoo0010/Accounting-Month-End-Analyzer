
import React, { useEffect, useState } from 'react';
import { responseError } from '@/lib/item-resolution';
import {
  CheckCircle2,
  RotateCcw,
  Sparkles,
  Loader2,
  FileText,
  MessageSquare,
  Link2,
  BookOpen,
} from 'lucide-react';
import { useSession } from '@/components/session-provider';
import { useAppNavigation } from '@/components/app-shell';
import { EmptyState } from '@/components/empty-state';
import { FlaggedStatusBadge } from '@/components/status-badges';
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
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { ScrollArea } from '@/components/ui/scroll-area';
import { formatMoney } from '@/lib/money';
import { resolveItem, WebhookError, WebhookTimeoutError } from '@/lib/webhook';
import type { CloseSession, FlaggedItem, ResolveItemResponse } from '@/lib/types';

export function OpenItemsTab({ session }: { session: CloseSession }) {
  const { updateFlaggedItem, decideFlaggedItem, settings, addJournalEntry } = useSession();
  const { setTab } = useAppNavigation();
  const [viewing, setViewing] = useState<FlaggedItem | null>(null);
  const [aiLoading, setAiLoading] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<ResolveItemResponse | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<{ id: string; message: string } | null>(null);

  const items = session.result?.flaggedItems ?? [];

  const openCount = items.filter(
    (i) => i.status === 'Open' || i.status === 'Reopened',
  ).length;
  const resolvedCount = items.filter((i) => i.status === 'Resolved').length;

  const handleResponse = (
    item: FlaggedItem,
    updates: Partial<FlaggedItem>,
  ) => {
    return updateFlaggedItem(session.id, item.id, updates);
  };

  const handleDecision = async (item: FlaggedItem, status: 'Resolved' | 'Reopened', response: string, reason?: string) => {
    setPending(item.id);
    setDecisionError(null);
    try {
      await decideFlaggedItem(session.id, item.id, status, response, reason);
    } catch (error) {
      setDecisionError({ id: item.id, message: error instanceof Error ? error.message : 'Unable to save this decision.' });
    } finally {
      setPending(null);
    }
  };

  const handleAiFollowUp = async (item: FlaggedItem) => {
    setAiLoading(item.id);
    setAiError(null);
    setAiResult(null);
    try {
      const result = await resolveItem(settings, {
        closeSessionId: session.id,
        flaggedItemId: item.id,
        accountantResponse: item.accountantResponse ?? '',
        relevantSourceData: item.sourceReference ?? null,
        currentJournalEntries: session.result?.proposedJournalEntries ?? [],
        trialBalanceAccounts: session.result?.trialBalanceAccounts ?? [],
      });
      setAiResult(result);
    } catch (err) {
      if (err instanceof WebhookTimeoutError) {
        setAiError(item.blocksApproval ? 'Request timed out. Server verification is still required before resolution.' : 'Request timed out. A meaningful accountant response is still required.');
      } else if (err instanceof WebhookError) {
        setAiError(`Webhook failed (status ${err.status}). ${item.blocksApproval ? 'Server verification is still required before resolution.' : 'A meaningful accountant response is still required.'}`);
      } else {
        setAiError(
          err instanceof Error ? err.message : 'AI follow-up unavailable. Resolve manually.',
        );
      }
    } finally {
      setAiLoading(null);
    }
  };

  const handleApplyAiEntries = (response: ResolveItemResponse) => {
    if (!session.result) return;
    for (const entry of response.proposedJournalEntries) {
      addJournalEntry(session.id, {
        ...entry,
        id: crypto.randomUUID(),
        closeSessionId: session.id,
        status: 'Needs Review',
        isManual: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    setAiResult(null);
    setTab('journal-entries');
  };

  if (items.length === 0) {
    return (
      <EmptyState
        icon={CheckCircle2}
        title="All open items resolved"
        description="There are no flagged accounting issues for this close session. The AI did not flag any items, or all flagged items have been resolved."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          Open Items
        </h2>
        <p className="text-sm text-muted-foreground">
          {session.companyName} · {session.accountingPeriod}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-2xl font-semibold text-amber-600">{openCount}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Open / Reopened</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-2xl font-semibold text-emerald-600">{resolvedCount}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Resolved</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-2xl font-semibold text-foreground">{items.length}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Total Flagged</p>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-3">
        {items.map((item) => (
          <FlaggedItemCard
            key={item.id}
            item={item}
            onView={() => setViewing(item)}
            onResolve={(response) => handleDecision(item, 'Resolved', response)}
            onReopen={(reason) => handleDecision(item, 'Reopened', '', reason)}
            onResponse={(updates) => handleResponse(item, updates)}
            pending={pending !== null}
            error={decisionError?.id === item.id ? decisionError.message : null}
          />
        ))}
      </div>

      {/* Detail / AI follow-up sheet */}
      <Sheet open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        <SheetContent className="w-full sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{viewing?.title}</SheetTitle>
            <SheetDescription>
              {viewing?.reasonFlagged}
            </SheetDescription>
          </SheetHeader>
          {viewing && (
            <ScrollArea className="mt-4 h-[calc(100vh-8rem)]">
              <div className="space-y-4 pr-2">
                {viewing.amount !== null && (
                  <div className="rounded-md border border-border bg-muted/30 p-3">
                    <p className="text-xs uppercase text-muted-foreground">Amount</p>
                    <p className="mt-0.5 text-lg font-semibold num">
                      {formatMoney(viewing.amount)}
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Description
                  </p>
                  <p className="mt-1 text-sm">{viewing.description}</p>
                </div>
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Suggested Treatment
                  </p>
                  <p className="mt-1 text-sm">{viewing.suggestedTreatment ?? '—'}</p>
                </div>
                {viewing.answerOptions.length > 0 && (
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Answer Options
                    </p>
                    <ul className="mt-1 space-y-1 text-sm">
                      {viewing.answerOptions.map((opt, i) => (
                        <li
                          key={i}
                          className="rounded-md border border-border px-3 py-2"
                        >
                          <p className="font-medium">{opt.label}</p>
                          {opt.accountName && (
                            <p className="text-xs text-muted-foreground">
                              {opt.accountNumber} — {opt.accountName}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* AI Follow-up */}
                <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4">
                  <div className="flex items-center justify-between">
                    <p className="flex items-center gap-1.5 text-sm font-medium text-blue-800">
                      <Sparkles className="h-4 w-4" /> AI Follow-Up
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleAiFollowUp(viewing)}
                      disabled={aiLoading === viewing.id}
                    >
                      {aiLoading === viewing.id ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Ask AI
                    </Button>
                  </div>
                  <p className="mt-1.5 text-xs text-blue-700">
                    Sends this item to the n8n resolve webhook. AI output is proposed only — you must approve before it applies.
                  </p>
                  {aiError && (
                    <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700">
                      {aiError}
                    </p>
                  )}
                  {aiResult && (
                    <div className="mt-3 space-y-3 rounded-md border border-blue-200 bg-card p-3 text-sm">
                      <div>
                        <p className="text-xs font-medium uppercase text-muted-foreground">
                          Explanation
                        </p>
                        <p className="mt-0.5">{aiResult.explanation}</p>
                      </div>
                      {aiResult.recommendedChanges.length > 0 && (
                        <div>
                          <p className="text-xs font-medium uppercase text-muted-foreground">
                            Recommended Changes
                          </p>
                          <ul className="mt-0.5 list-inside list-disc">
                            {aiResult.recommendedChanges.map((c, i) => (
                              <li key={i}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {aiResult.remainingQuestions.length > 0 && (
                        <div>
                          <p className="text-xs font-medium uppercase text-muted-foreground">
                            Remaining Questions
                          </p>
                          <ul className="mt-0.5 list-inside list-disc">
                            {aiResult.remainingQuestions.map((q, i) => (
                              <li key={i}>{q}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {aiResult.proposedJournalEntries.length > 0 && (
                        <Button
                          size="sm"
                          onClick={() => handleApplyAiEntries(aiResult)}
                        >
                          <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                          Apply {aiResult.proposedJournalEntries.length} Proposed Entries
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {/* Linked entries */}
                {viewing.linkedJournalEntryIds.length > 0 && (
                  <div>
                    <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <Link2 className="h-3.5 w-3.5" /> Linked Journal Entries
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {viewing.linkedJournalEntryIds.length} linked entr
                      {viewing.linkedJournalEntryIds.length === 1 ? 'y' : 'ies'}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2"
                      onClick={() => setTab('journal-entries')}
                    >
                      <BookOpen className="mr-1.5 h-3.5 w-3.5" />
                      View Entries
                    </Button>
                  </div>
                )}
              </div>
            </ScrollArea>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function FlaggedItemCard({
  item,
  onView,
  onResolve,
  onReopen,
  onResponse,
  pending,
  error,
}: {
  item: FlaggedItem;
  onView: () => void;
  onResolve: (response: string) => Promise<void>;
  onReopen: (reason: string) => Promise<void>;
  onResponse: (updates: Partial<FlaggedItem>) => Promise<void>;
  pending: boolean;
  error: string | null;
}) {
  const [response, setResponse] = useState(item.accountantResponse ?? '');
  const [notes, setNotes] = useState(item.notes);
  const [selected, setSelected] = useState<string | null>(item.selectedOptionLabel);
  const [reopening, setReopening] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  useEffect(() => {
    setResponse(item.accountantResponse ?? '');
    setSelected(item.selectedOptionLabel);
    setReopening(false);
    setReopenReason('');
  }, [item.status, item.statusDecision?.timestamp]);
  const saveResponse = async (updates: Partial<FlaggedItem>) => {
    try { await onResponse(updates); setSaveError(null); }
    catch (error) { setSaveError(error instanceof Error ? error.message : 'Response could not be saved.'); }
  };

  const isResolved = item.status === 'Resolved';

  return (
    <Card className={isResolved ? 'opacity-75' : undefined}>
      <CardContent className="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">
                {item.itemId ?? item.id.slice(0, 8)}
              </span>
              <FlaggedStatusBadge status={item.status} />
              {item.blocksApproval && !isResolved && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                  Blocks approval
                </span>
              )}
            </div>
            <h3 className="mt-1 text-sm font-semibold text-foreground">
              {item.title}
            </h3>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {item.description}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {item.amount !== null && (
                <span className="num font-medium text-foreground">
                  {formatMoney(item.amount)}
                </span>
              )}
              <span>Reason: {item.reasonFlagged}</span>
              {item.sourceText && <span>Source: {item.sourceText}</span>}
              {item.relatedCandidateId && <span>Related entry: {item.relatedCandidateId}</span>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" onClick={onView}>
              <FileText className="mr-1.5 h-3.5 w-3.5" />
              Details
            </Button>
            {isResolved ? (
              <Button variant="outline" size="sm" disabled={pending} onClick={() => setReopening(true)}>
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Reopen
              </Button>
            ) : (
              <Button size="sm" disabled={pending || !!responseError(response, item)} onClick={() => onResolve(response)}>
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                Resolve
              </Button>
            )}
          </div>
        </div>

        {(error || saveError) && <p role="alert" className="mt-3 text-sm text-destructive">{error || saveError}</p>}
        {reopening && <div className="mt-3 space-y-2 border-t border-border pt-3">
          <Label htmlFor={`reason-${item.id}`}>Reason for reopening</Label>
          <Textarea id={`reason-${item.id}`} value={reopenReason} onChange={e => setReopenReason(e.target.value)} />
          <Button size="sm" disabled={pending || !reopenReason.trim()} onClick={() => onReopen(reopenReason)}>Confirm Reopen</Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setReopening(false)}>Cancel</Button>
        </div>}

        {!isResolved && (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            {item.answerOptions.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs">Select Classification</Label>
                <Select
                  value={selected ?? '__none__'}
                  onValueChange={(v) => {
                    const val = v === '__none__' ? null : v;
                    setSelected(val);
                    void saveResponse({ selectedOptionLabel: val });
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Choose a suggested treatment…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— None —</SelectItem>
                    {item.answerOptions.map((opt, i) => (
                      <SelectItem key={i} value={opt.label}>
                        {opt.label}
                        {opt.accountName ? ` (${opt.accountName})` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`response-${item.id}`} className="text-xs flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5" /> Accountant Response
              </Label>
              <Textarea
                id={`response-${item.id}`}
                rows={2}
                value={response}
                placeholder="Describe the accounting treatment you are confirming…"
                onChange={(e) => setResponse(e.target.value)}
                disabled={pending}
                onBlur={() => void saveResponse({ accountantResponse: response })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Notes</Label>
              <Input
                value={notes}
                placeholder="Optional internal notes"
                onChange={(e) => setNotes(e.target.value)}
                disabled={pending}
                onBlur={() => void saveResponse({ notes })}
              />
            </div>
          </div>
        )}
        {isResolved && item.accountantResponse && (
          <div className="mt-3 border-t border-border pt-3 text-sm">
            <p className="text-xs font-medium uppercase text-muted-foreground">
              Resolution
            </p>
            <p className="mt-0.5">{item.accountantResponse}</p>
          </div>
        )}
        {!!item.resolutionHistory?.length && <details className="mt-3 border-t border-border pt-3 text-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Status &amp; resolution history</summary>
          <div className="mt-2 space-y-3">{item.resolutionHistory.map(record => <div key={record.id}>
            <p className="font-medium">{record.previousStatus} → {record.newStatus} · {record.timestamp}</p>
            <p className="text-xs text-muted-foreground">Accountant ID: {record.userId}</p>
            {record.accountantResponse && <p>Historical response: {record.accountantResponse}</p>}
            {record.reason && <p>Reopening reason: {record.reason}</p>}
            {record.supportingEvidence.map((evidence, index) => <p key={index} className="text-xs">Evidence: {evidence}</p>)}
            {record.verification?.evidence.map((evidence, index) => <p key={index} className="text-xs">Verified evidence: {evidence}</p>)}
          </div>)}</div>
        </details>}
      </CardContent>
    </Card>
  );
}
