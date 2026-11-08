import type { CloseSession, FlaggedItem, ItemStatusAudit } from './types';
import { isEntryBalanced } from './accounting';

export function responseError(response: unknown, item?: FlaggedItem): string | null {
  if (typeof response !== 'string') return 'Enter a meaningful Accountant Response.';
  const text = response.trim();
  const normalized = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const substantive = normalized.replace(/\b(resolved|resolve|by|accountant|confirmed|confirm|done|okay|ok|reviewed|checked|approved|complete|completed|issue|item|is|has|been|the|this|i|have|was|and|all)\b/g, ' ').trim();
  if (text.length < 20 || normalized.split(/\s+/).length < 4 || new Set(substantive.split(/\s+/).filter(Boolean)).size < 2) {
    return 'Describe the accounting treatment and what evidence you checked; generic completion text is not sufficient.';
  }
  const previous = item?.resolutionHistory?.find((record) => record.newStatus === 'Resolved');
  if (item?.status === 'Reopened' && previous?.accountantResponse?.trim() === text) {
    return 'Enter a fresh response for this reopened item, not its previous resolution.';
  }
  return null;
}

export function itemDependencyIds(item: FlaggedItem, session: CloseSession): string[] {
  const entries = session.result?.proposedJournalEntries ?? [];
  const related = entries.filter(e => e.closeSessionId === session.id &&
    (e.id === item.relatedCandidateId || e.candidateId === item.relatedCandidateId ||
      item.linkedJournalEntryIds?.some(id => id === e.id || id === e.candidateId)));
  return [...new Set([...(item.dependsOnItemIds ?? []), ...(item.dependsOnCandidateIds ?? []),
    ...related.flatMap(e => e.dependsOnCandidateIds ?? [])])];
}

/** Follow declared relationships, never names or company-specific examples. */
export function dependencyErrors(item: FlaggedItem, session: CloseSession): string[] {
  const errors: string[] = [];
  const items = session.result?.flaggedItems ?? [];
  const entries = session.result?.proposedJournalEntries ?? [];
  const visit = (id: string, path: Set<string>) => {
    if (path.has(id)) { errors.push(`Circular dependency: ${id}`); return; }
    const next = new Set(path).add(id);
    const prerequisite = items.find(i => i.closeSessionId === session.id && (i.id === id || i.itemId === id));
    if (prerequisite) {
      if (prerequisite.status !== 'Resolved') errors.push(`Resolve prerequisite: ${prerequisite.title}`);
      for (const dependency of itemDependencyIds(prerequisite, session)) visit(dependency, next);
      return;
    }
    const entry = entries.find(e => e.closeSessionId === session.id && (e.id === id || e.candidateId === id));
    if (!entry) { errors.push(`Missing dependency: ${id}`); return; }
    if (!isEntryBalanced(entry) || entry.status === 'Rejected') errors.push(`Revalidate prerequisite entry: ${entry.description || id}`);
    for (const blocker of items.filter(i => i.closeSessionId === session.id && i.blocksApproval &&
      (i.relatedCandidateId === id || i.linkedJournalEntryIds?.includes(id)))) {
      if (blocker.status !== 'Resolved') errors.push(`Resolve prerequisite: ${blocker.title}`);
    }
    for (const dependency of entry.dependsOnCandidateIds ?? []) visit(dependency, next);
  };
  for (const id of itemDependencyIds(item, session)) visit(id, new Set([item.itemId ?? item.id]));
  return [...new Set(errors)];
}

export function resolutionStateKey(session: CloseSession): string {
  return JSON.stringify([session.result?.flaggedItems, session.result?.proposedJournalEntries, session.result?.trialBalanceAccounts]);
}

export function applyItemDecision(session: CloseSession, itemId: string, audit: ItemStatusAudit): CloseSession {
  const item = session.result?.flaggedItems.find(i => i.id === itemId);
  if (!session.result || !item) throw new Error('Open Item not found.');
  if (item.status !== audit.previousStatus) throw new Error('This item changed. Review it again.');
  if (audit.newStatus === 'Resolved') {
    const error = responseError(audit.accountantResponse, item);
    if (error) throw new Error(error);
    const dependencies = dependencyErrors(item, session);
    if (dependencies.length) throw new Error(dependencies.join('; '));
    if (item.blocksApproval && !audit.verification) throw new Error('Server verification is required for this approval blocker.');
  }
  if (audit.newStatus === 'Reopened' && !audit.reason?.trim()) throw new Error('A reopening reason is required.');
  const history = [...(item.resolutionHistory ?? [])];
  // Preserve a legacy resolution without inventing an identity or timestamp.
  if (item.status === 'Resolved' && !history.some(h => h.newStatus === 'Resolved')) {
    history.unshift({ id: `${audit.id}-previous`, previousStatus: 'Open', newStatus: 'Resolved',
      accountantResponse: item.accountantResponse, userId: item.statusDecision?.user ?? 'Legacy accountant (identity unavailable)',
      timestamp: item.statusDecision?.timestamp ?? item.updatedAt, supportingEvidence: [item.notes].filter(Boolean) });
  }
  const updated: FlaggedItem = { ...item, status: audit.newStatus,
    accountantResponse: audit.newStatus === 'Reopened' ? null : audit.accountantResponse,
    selectedOptionLabel: audit.newStatus === 'Reopened' ? null : item.selectedOptionLabel,
    statusDecision: { status: audit.newStatus, timestamp: audit.timestamp, user: audit.userId },
    resolutionHistory: [audit, ...history], reopeningReason: audit.newStatus === 'Reopened' ? audit.reason : undefined,
    updatedAt: audit.timestamp };
  return { ...session, updatedAt: audit.timestamp,
    result: { ...session.result, flaggedItems: session.result.flaggedItems.map(i => i.id === itemId ? updated : i) },
    editHistory: [{ id: audit.id, timestamp: audit.timestamp, user: audit.userId, action: 'Update Flagged Item',
      target: itemId, details: `Flagged item marked ${audit.newStatus}`, itemStatusAudit: audit }, ...session.editHistory] };
}

export function verificationError(raw: unknown, sessionId: string, itemId: string, dependencies: string[]): string | null {
  if (!raw || typeof raw !== 'object') return 'The verification service did not confirm this issue was addressed.';
  const result = raw as Record<string, unknown>;
  const validated = Array.isArray(result.validatedDependencyIds) ? result.validatedDependencyIds : [];
  if (result.verified !== true || result.issueAddressed !== true || result.closeSessionId !== sessionId || result.itemId !== itemId ||
      !Array.isArray(result.evidence) || !result.evidence.length || result.evidence.some(e => typeof e !== 'string' || !e.trim()) ||
      !Array.isArray(result.validatedDependencyIds) || dependencies.some(id => !validated.includes(id))) {
    return 'Verification is incomplete: the service must confirm the issue, supporting evidence, and every dependency.';
  }
  return null;
}