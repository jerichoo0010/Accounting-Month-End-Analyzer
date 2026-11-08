import type { CloseSession, FlaggedItem, FlaggedItemStatus } from './types';

/** Exact matches only: "Unresolved" contains "resolved" but is not resolved. */
export function mapItemStatus(value: unknown): FlaggedItemStatus {
  switch (typeof value === 'string' ? value.trim().toLowerCase() : '') {
    case 'resolved': return 'Resolved';
    case 'reopened': return 'Reopened';
    case 'unresolved':
    case 'open':
    default: return 'Open';
  }
}

function decisionStatus(session: CloseSession, item: FlaggedItem): FlaggedItemStatus | undefined {
  if (item.statusDecision) return item.statusDecision.status;
  // Older accountant actions are recorded newest-first. Notes/answers alone are not resolutions.
  for (const record of session.editHistory ?? []) {
    if (record.action !== 'Update Flagged Item' ||
        ![item.id, item.itemId].includes(record.target)) continue;
    const match = /^Flagged item marked (Open|Resolved|Reopened)$/.exec(record.details);
    if (match) return mapItemStatus(match[1]);
  }
  return undefined;
}

/** Deduplicate within a session; prefer the copy with an accountant decision. */
export function uniqueFlaggedItems(items: FlaggedItem[], session?: CloseSession): FlaggedItem[] {
  const byKey = new Map<string, FlaggedItem>();
  for (const item of items) {
    const key = JSON.stringify([session?.id ?? item.closeSessionId, item.itemId ?? item.id]);
    const old = byKey.get(key);
    if (!old || (session && decisionStatus(session, item) && !decisionStatus(session, old))) {
      byKey.set(key, item);
    }
  }
  return [...byKey.values()];
}

/** Repair statuses only, never renormalize amounts or journal entries. */
export function repairFlaggedItemStatuses(session: CloseSession): CloseSession {
  if (!session.result) return session;
  const rawItems = session.result.rawResponse?.flaggedItems;
  const rawById = new Map<string, Record<string, unknown>>();
  if (Array.isArray(rawItems)) {
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const value = raw as Record<string, unknown>;
      const id = value.itemId ?? value.id;
      if (typeof id === 'string' && !rawById.has(id)) rawById.set(id, value);
    }
  }
  let changed = false;
  const items = uniqueFlaggedItems(session.result.flaggedItems, session).map((item) => {
    const raw = rawById.get(item.itemId ?? item.id);
    const status = decisionStatus(session, item) ?? mapItemStatus(raw ? raw.status : item.status);
    if (status === item.status) return item;
    changed = true;
    return { ...item, status };
  });
  changed ||= items.length !== session.result.flaggedItems.length;
  if (!changed) return session;
  return {
    ...session,
    result: { ...session.result, flaggedItems: items },
    editHistory: [{
      id: crypto.randomUUID(), timestamp: new Date().toISOString(), user: 'System',
      action: 'Repair Imported Item Statuses', target: session.id,
      details: 'Corrected webhook status mapping and duplicate items; retained accountant decisions and journal entries.',
    }, ...(session.editHistory ?? [])],
  };
}

/** A retry must not discard accountant decisions, responses, notes or their provenance. */
export function preserveFlaggedItemDecisions(incoming: FlaggedItem[], session: CloseSession): FlaggedItem[] {
  const previous = new Map((session.result?.flaggedItems ?? []).map((item) => [item.itemId ?? item.id, item]));
  return uniqueFlaggedItems(incoming, session).map((item) => {
    const old = previous.get(item.itemId ?? item.id);
    if (!old) return item;
    return {
      ...item,
      status: decisionStatus(session, old) ?? item.status,
      statusDecision: old.statusDecision,
      accountantResponse: old.accountantResponse,
      selectedOptionLabel: old.selectedOptionLabel,
      notes: old.notes,
      resolutionHistory: old.resolutionHistory,
      reopeningReason: old.reopeningReason,
      // Imported data may add safety relationships, never remove existing ones.
      blocksApproval: old.blocksApproval || item.blocksApproval,
      linkedJournalEntryIds: [...new Set([...(old.linkedJournalEntryIds ?? []), ...(item.linkedJournalEntryIds ?? [])])],
      relatedCandidateId: item.relatedCandidateId ?? old.relatedCandidateId,
      dependsOnItemIds: [...new Set([...(old.dependsOnItemIds ?? []), ...(item.dependsOnItemIds ?? [])])],
      dependsOnCandidateIds: [...new Set([...(old.dependsOnCandidateIds ?? []), ...(item.dependsOnCandidateIds ?? [])])],
    };
  }).concat([...previous.values()].filter(old => !incoming.some(item => (item.itemId ?? item.id) === (old.itemId ?? old.id)) &&
    (decisionStatus(session, old) !== undefined || !!old.resolutionHistory?.length)));
}