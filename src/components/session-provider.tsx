
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useServerFn } from '@tanstack/react-start';
import { verifyItemDecision } from '@/lib/item-resolution.functions';
import {
  createAnalysisJob,
  getAnalysisJobStatus,
} from '@/lib/analysis-jobs.functions';
import { resolutionStateKey } from '@/lib/item-resolution';
import {
  clearAllData,
  DEFAULT_SETTINGS,
  deleteSession as dbDeleteSession,
  exportSnapshot,
  getAllSessions,
  getDocumentsForSession,
  getSettings,
  importSnapshot,
  putSession,
  putSettings,
  putDocument,
  getSession,
  commitItemDecision,
} from '@/lib/db';
import {
  analyzePacket,
  buildAnalysisCallbackUrl,
  WebhookError,
  WebhookTimeoutError,
  type AnalysisProgress,
} from '@/lib/webhook';
import { approvalBlockers, repairLegacyResult } from '@/lib/normalize';
import { preserveFlaggedItemDecisions } from '@/lib/flagged-items';
import { companyMappingKey } from '@/lib/report-configuration';
import {
  recomputeEntryImpacts,
  computeNetIncomeImpact,
  isEntryBalanced,
} from '@/lib/accounting';
import type {
  AppSettings,
  CloseSession,
  EditRecord,
  FlaggedItem,
  JournalEntry,
  JournalEntryStatus,
  ProcessingResult,
  UploadedDocument,
} from '@/lib/types';

export interface NewSessionArgs {
  companyName: string;
  accountingPeriod: string;
}

export interface AnalyzeArgs {
  companyName: string;
  accountingPeriod: string;
  monthEndWorkbook: File;
  supportingDocuments: File;
  previousFinancialStatements: File;
  additionalDocuments?: File[];
}

export interface RunAnalysisArgs {
  sessionId: string;
  companyName: string;
  accountingPeriod: string;
  monthEndWorkbook: File;
  supportingDocuments: File;
  previousFinancialStatements: File;
  additionalDocuments?: File[];
}

export interface SessionContextValue {
  sessions: CloseSession[];
  activeSession: CloseSession | null;
  settings: AppSettings;
  loaded: boolean;
  error: string | null;
  analysisProgress: AnalysisProgress | null;
  // Session selection
  selectSession: (id: string | null) => void;
  // New close - one-shot (kept for backward compat)
  analyzeDocuments: (args: AnalyzeArgs) => Promise<CloseSession>;
  // New close - split flow: create empty session, then run analysis inside it
  createSession: (args: NewSessionArgs) => Promise<CloseSession>;
  runAnalysis: (args: RunAnalysisArgs) => Promise<CloseSession>;
  clearError: () => void;
  // Journal entries
  updateJournalEntry: (
    sessionId: string,
    entryId: string,
    updates: Partial<JournalEntry>,
  ) => void;
  addJournalEntry: (sessionId: string, entry: JournalEntry) => void;
  deleteJournalEntry: (sessionId: string, entryId: string) => void;
  setJournalEntryStatus: (
    sessionId: string,
    entryId: string,
    status: JournalEntryStatus,
  ) => void;
  // Flagged items
  updateFlaggedItem: (
    sessionId: string,
    itemId: string,
    updates: Partial<FlaggedItem>,
  ) => Promise<void>;
  decideFlaggedItem: (sessionId: string, itemId: string, newStatus: 'Resolved' | 'Reopened', response: string, reason?: string) => Promise<void>;
  // Settings & data
  saveSettings: (s: AppSettings) => Promise<void>;
  removeSession: (id: string) => Promise<void>;
  clearAll: () => Promise<void>;
  exportData: () => Promise<void>;
  importData: (json: string) => Promise<void>;
  refreshSessions: () => Promise<void>;
  // Documents
  getDocuments: (sessionId: string) => Promise<UploadedDocument[]>;
}

// Keep one context object across hot reloads so live edits don't split provider and consumers.
const globalKey = '__closeflowSessionContext' as const;
const g = globalThis as unknown as Record<string, React.Context<SessionContextValue | null>>;
const SessionContext: React.Context<SessionContextValue | null> =
  g[globalKey] ?? (g[globalKey] = createContext<SessionContextValue | null>(null));

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const verifyDecision = useServerFn(verifyItemDecision);
  const startAnalysisJob = useServerFn(createAnalysisJob);
  const checkAnalysisJob = useServerFn(getAnalysisJobStatus);
  const [sessions, setSessions] = useState<CloseSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgress | null>(null);
  const activeSessionIdRef = useRef(activeSessionId);
  const itemWritesRef = useRef<Promise<void>>(Promise.resolve());
  activeSessionIdRef.current = activeSessionId;

  const refreshSessions = useCallback(async () => {
    let all = await getAllSessions();
    // Repair results stored before n8n dollar amounts were converted to cents.
    let repaired = false;
    for (const sess of all) {
      if (!sess.result) continue;
      const edited = new Set(
        (sess.editHistory ?? [])
          .filter((h) => h.action === 'Edit Journal Entry')
          .map((h) => h.target),
      );
      const fixed = repairLegacyResult(sess.result, edited);
      if (!fixed) continue;
      fixed.proposedJournalEntries = recomputeEntryImpacts(
        fixed.proposedJournalEntries,
        fixed.trialBalanceAccounts,
      );
      await putSession({ ...sess, result: fixed });
      repaired = true;
    }
    if (repaired) all = await getAllSessions();
    setSessions(all);
    // Keep active session in sync if it still exists.
    if (activeSessionIdRef.current) {
      const found = all.find((s) => s.id === activeSessionIdRef.current);
      if (!found) setActiveSessionId(null);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const s = await getSettings();
      setSettings(s);
      await refreshSessions();
      setLoaded(true);
    })();
  }, [refreshSessions]);

  useEffect(() => {
    const sync = () => { void refreshSessions(); };
    window.addEventListener('focus', sync);
    return () => window.removeEventListener('focus', sync);
  }, [refreshSessions]);

  const activeSession = useMemo(
    () => (activeSessionId ? sessions.find((s) => s.id === activeSessionId) ?? null : null),
    [activeSessionId, sessions],
  );

  const selectSession = useCallback((id: string | null) => {
    setActiveSessionId(id);
  }, []);

  const persistSession = useCallback(async (session: CloseSession) => {
    await putSession(session);
    await refreshSessions();
  }, [refreshSessions]);

  const addEditRecord = (
    session: CloseSession,
    action: string,
    target: string,
    details: string,
  ): EditRecord[] => {
    const record: EditRecord = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      action,
      target,
      details,
      user: 'Accountant',
    };
    return [record, ...session.editHistory];
  };

  const clearError = useCallback(() => setError(null), []);

  const storeFilesForSession = useCallback(
    async (
      closeSessionId: string,
      args: {
        monthEndWorkbook: File;
        supportingDocuments: File;
        previousFinancialStatements: File;
        additionalDocuments?: File[];
      },
    ): Promise<string[]> => {
      const docMeta: UploadedDocument[] = [];
      const storeDoc = async (
        category: UploadedDocument['category'],
        file: File,
      ): Promise<UploadedDocument> => {
        const doc: UploadedDocument = {
          id: crypto.randomUUID(),
          closeSessionId,
          category,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          blob: file,
          uploadedAt: new Date().toISOString(),
        };
        await putDocument(doc);
        return doc;
      };
      docMeta.push(await storeDoc('month_end_workbook', args.monthEndWorkbook));
      docMeta.push(await storeDoc('supporting_documents', args.supportingDocuments));
      docMeta.push(
        await storeDoc('previous_financial_statements', args.previousFinancialStatements),
      );
      for (const f of args.additionalDocuments ?? []) {
        docMeta.push(await storeDoc('additional', f));
      }
      return docMeta.map((d) => d.id);
    },
    [],
  );

  const executeAnalysis = useCallback(
    async (
      session: CloseSession,
      args: {
        monthEndWorkbook: File;
        supportingDocuments: File;
        previousFinancialStatements: File;
        additionalDocuments?: File[];
      },
    ): Promise<CloseSession> => {
      setError(null);
      // Store uploaded files in IndexedDB.
      const docIds = await storeFilesForSession(session.id, args);
      const withDocs: CloseSession = {
        ...session,
        documentIds: docIds,
        status: 'Processing',
        updatedAt: new Date().toISOString(),
      };
      await putSession(withDocs);
      await refreshSessions();

      try {
        let jobHandle:
          | { jobId: string; callbackUrl: string; callbackToken: string; readToken: string }
          | undefined;
        try {
          const created = await startAnalysisJob({
            data: { closeSessionId: session.id },
          });
          jobHandle = {
            jobId: created.jobId,
            callbackUrl: buildAnalysisCallbackUrl(window.location.origin, created.jobId),
            callbackToken: created.callbackToken,
            readToken: created.readToken,
          };
        } catch (jobErr) {
          console.warn('Could not create async analysis job; falling back to direct webhook:', jobErr);
        }

        const result: ProcessingResult = await analyzePacket({
          url: settings.analyzeWebhookUrl,
          closeSessionId: session.id,
          companyName: session.companyName,
          accountingPeriod: session.accountingPeriod,
          monthEndWorkbook: args.monthEndWorkbook,
          supportingDocuments: args.supportingDocuments,
          previousFinancialStatements: args.previousFinancialStatements,
          additionalDocuments: args.additionalDocuments,
          timeoutMs: settings.requestTimeoutMs,
          ...(jobHandle
            ? {
                job: jobHandle,
                pollJob: (jobId: string, readToken: string) =>
                  checkAnalysisJob({ data: { jobId, readToken } }),
              }
            : {}),
          onProgress: (progress) => setAnalysisProgress(progress),
        });

        const entries = recomputeEntryImpacts(
          result.proposedJournalEntries,
          result.trialBalanceAccounts,
        );

        const latestSession = (await getSession(session.id)) ?? session;
        const latestSettings = await getSettings();
        const updated: CloseSession = {
          ...withDocs,
          reportConfiguration: latestSession.reportConfiguration ?? (latestSettings.companyReportMappings?.[companyMappingKey(session.companyName)] ? { accountMappings:latestSettings.companyReportMappings[companyMappingKey(session.companyName)], confirmedBy:'Inherited company reporting policy', confirmedAt:new Date().toISOString() } : undefined),
          editHistory: latestSession.editHistory,
          status: 'Awaiting Review',
          updatedAt: new Date().toISOString(),
          result: {
            ...result,
            proposedJournalEntries: entries,
            flaggedItems: preserveFlaggedItemDecisions(result.flaggedItems, latestSession),
          },
        };
        await putSession(updated);
        await refreshSessions();
        return updated;
      } catch (err) {
        const message =
          err instanceof WebhookTimeoutError
            ? `The analysis request timed out. Check the webhook URL in Settings and that the n8n workflow is running. (${err.message})`
            : err instanceof WebhookError
              ? `Webhook request failed (status ${err.status}). Verify the webhook URL in Settings. ${err.body ? 'Response: ' + err.body.slice(0, 200) : ''}`
              : err instanceof Error
                ? `Analysis failed: ${err.message}`
                : 'Analysis failed due to an unknown error.';
        const failed: CloseSession = {
          ...withDocs,
          status: 'Failed',
          updatedAt: new Date().toISOString(),
          lastError: message,
        };
        await putSession(failed);
        await refreshSessions();
        setError(message);
        throw err;
      } finally {
        setAnalysisProgress(null);
      }
    },
    [checkAnalysisJob, refreshSessions, settings, startAnalysisJob, storeFilesForSession],
  );

  const createSession = useCallback(
    async (args: NewSessionArgs): Promise<CloseSession> => {
      setError(null);
      const closeSessionId = crypto.randomUUID();
      const now = new Date().toISOString();
      const session: CloseSession = {
        id: closeSessionId,
        companyName: args.companyName,
        accountingPeriod: args.accountingPeriod,
        status: 'Draft',
        createdAt: now,
        updatedAt: now,
        documentIds: [],
        editHistory: [],
      };
      await putSession(session);
      await refreshSessions();
      setActiveSessionId(closeSessionId);
      return session;
    },
    [refreshSessions],
  );

  const runAnalysis = useCallback(
    async (args: RunAnalysisArgs): Promise<CloseSession> => {
      const current = await getSession(args.sessionId);
      if (!current) throw new Error('Session not found');
      return executeAnalysis(current, args);
    },
    [executeAnalysis],
  );

  const analyzeDocuments = useCallback(
    async (args: AnalyzeArgs): Promise<CloseSession> => {
      setError(null);
      const closeSessionId = crypto.randomUUID();
      const now = new Date().toISOString();
      const session: CloseSession = {
        id: closeSessionId,
        companyName: args.companyName,
        accountingPeriod: args.accountingPeriod,
        status: 'Processing',
        createdAt: now,
        updatedAt: now,
        documentIds: [],
        editHistory: [],
      };
      await putSession(session);
      await refreshSessions();
      setActiveSessionId(closeSessionId);
      return executeAnalysis(session, args);
    },
    [executeAnalysis, refreshSessions],
  );

  const updateSessionResult = useCallback(
    async (
      sessionId: string,
      mutator: (session: CloseSession) => CloseSession,
      editRecord?: { action: string; target: string; details: string },
    ) => {
      const current = await getSession(sessionId);
      if (!current) return;
      let next = mutator(current);
      if (editRecord) {
        next = {
          ...next,
          editHistory: addEditRecord(
            next,
            editRecord.action,
            editRecord.target,
            editRecord.details,
          ),
        };
      }
      next.updatedAt = new Date().toISOString();
      await persistSession(next);
    },
    [persistSession],
  );

  const updateJournalEntry = useCallback(
    (sessionId: string, entryId: string, updates: Partial<JournalEntry>) => {
      void updateSessionResult(
        sessionId,
        (session) => {
          if (!session.result) return session;
          const result = session.result;
          const entries = session.result.proposedJournalEntries.map((e) => {
            if (e.id !== entryId) return e;
            const merged: JournalEntry = {
              ...e,
              ...updates,
              status: updates.status ?? e.status,
              lines: updates.lines ?? e.lines,
              updatedAt: new Date().toISOString(),
            };
            // Revalidate the actual edited entry against freshly persisted blockers before approval.
            if (updates.status === 'Approved' &&
                (!isEntryBalanced(merged) || approvalBlockers(merged, result.flaggedItems, result.proposedJournalEntries).length > 0)) {
              merged.status = e.status;
            }
            merged.netIncomeImpact = computeNetIncomeImpact(
              merged,
              result.trialBalanceAccounts,
            );
            return merged;
          });
          return {
            ...session,
            status: 'In Review',
            result: { ...session.result, proposedJournalEntries: entries },
          };
        },
        {
          action: 'Edit Journal Entry',
          target: entryId,
          details: `Updated journal entry ${updates.description ?? ''}`.trim(),
        },
      );
    },
    [updateSessionResult],
  );

  const addJournalEntry = useCallback(
    (sessionId: string, entry: JournalEntry) => {
      void updateSessionResult(
        sessionId,
        (session) => {
          if (!session.result) return session;
          const entries = [...session.result.proposedJournalEntries, entry];
          return {
            ...session,
            status: 'In Review',
            result: { ...session.result, proposedJournalEntries: entries },
          };
        },
        {
          action: 'Add Journal Entry',
          target: entry.id,
          details: `Added manual entry: ${entry.description}`,
        },
      );
    },
    [updateSessionResult],
  );

  const deleteJournalEntry = useCallback(
    (sessionId: string, entryId: string) => {
      void updateSessionResult(
        sessionId,
        (session) => {
          if (!session.result) return session;
          const entries = session.result.proposedJournalEntries.filter(
            (e) => e.id !== entryId,
          );
          return {
            ...session,
            result: { ...session.result, proposedJournalEntries: entries },
          };
        },
        {
          action: 'Delete Journal Entry',
          target: entryId,
          details: 'Deleted draft journal entry',
        },
      );
    },
    [updateSessionResult],
  );

  const setJournalEntryStatus = useCallback(
    (sessionId: string, entryId: string, status: JournalEntryStatus) => {
      void updateSessionResult(
        sessionId,
        (session) => {
          if (!session.result) return session;
          const target = session.result.proposedJournalEntries.find((e) => e.id === entryId);
          if (!target) return session;
          if (status === 'Approved') {
            if (!isEntryBalanced(target)) return session;
            if (approvalBlockers(target, session.result.flaggedItems, session.result.proposedJournalEntries).length > 0) return session;
          }
          const entries = session.result.proposedJournalEntries.map((e) =>
            e.id === entryId ? { ...e, status, updatedAt: new Date().toISOString() } : e,
          );
          return {
            ...session,
            status: 'In Review',
            result: { ...session.result, proposedJournalEntries: entries },
          };
        },
        {
          action: 'Change Entry Status',
          target: entryId,
          details: `Status set to ${status}`,
        },
      );
    },
    [updateSessionResult],
  );

  const updateFlaggedItem = useCallback(
    async (sessionId: string, itemId: string, updates: Partial<FlaggedItem>) => {
      if (updates.status) throw new Error('Use the verified resolution action to change item status.');
      const write = itemWritesRef.current.then(() => updateSessionResult(
        sessionId,
        (session) => {
          if (!session.result) return session;
          const items = session.result.flaggedItems.map((it) =>
            it.id === itemId
              ? { ...it, accountantResponse: it.status === 'Resolved' ? it.accountantResponse : updates.accountantResponse ?? it.accountantResponse,
                  selectedOptionLabel: updates.selectedOptionLabel ?? it.selectedOptionLabel,
                  notes: updates.notes ?? it.notes, updatedAt: new Date().toISOString() }
              : it,
          );
          return {
            ...session,
            result: { ...session.result, flaggedItems: items },
          };
        },
        {
          action: 'Update Flagged Item',
          target: itemId,
          details: updates.status
            ? `Flagged item marked ${updates.status}`
            : 'Flagged item updated',
        },
      ));
      itemWritesRef.current = write.catch(() => {});
      await write;
    },
    [updateSessionResult],
  );

  const decideFlaggedItem = useCallback(async (sessionId: string, itemId: string, newStatus: 'Resolved' | 'Reopened', response: string, reason?: string) => {
    await itemWritesRef.current;
    const current = await getSession(sessionId);
    if (!current) throw new Error('Session not found.');
    const item = current.result?.flaggedItems.find(i => i.id === itemId);
    if (!item) throw new Error('Open Item not found.');
    const expectedState = resolutionStateKey(current);
    const result = await verifyDecision({ data: { session: current, itemId, newStatus, response, reason,
      evidence: [item.notes, item.sourceText ?? '', item.sourceReference ? JSON.stringify(item.sourceReference) : ''].filter(Boolean) } });
    if (!result.audit) throw new Error(result.error ?? 'Resolution could not be verified.');
    await commitItemDecision(sessionId, itemId, expectedState, result.audit);
    await refreshSessions();
  }, [verifyDecision, refreshSessions]);

  const saveSettings = useCallback(async (s: AppSettings) => {
    await putSettings(s);
    setSettings(s);
  }, []);

  const removeSession = useCallback(
    async (id: string) => {
      await dbDeleteSession(id);
      if (activeSessionIdRef.current === id) setActiveSessionId(null);
      await refreshSessions();
    },
    [refreshSessions],
  );

  const clearAll = useCallback(async () => {
    await clearAllData();
    setActiveSessionId(null);
    setSettings(DEFAULT_SETTINGS);
    await refreshSessions();
  }, [refreshSessions]);

  const exportData = useCallback(async () => {
    const { downloadFile } = await import('@/lib/export');
    const snap = await exportSnapshot();
    downloadFile(
      `closeflow-export-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(snap, null, 2),
      'application/json',
    );
  }, []);

  const importData = useCallback(
    async (json: string) => {
      const snap = JSON.parse(json);
      await importSnapshot(snap);
      if (snap.settings) setSettings(snap.settings);
      await refreshSessions();
    },
    [refreshSessions],
  );

  const getDocuments = useCallback(
    (sessionId: string) => getDocumentsForSession(sessionId),
    [],
  );

  const value: SessionContextValue = {
    sessions,
    activeSession,
    settings,
    loaded,
    error,
    analysisProgress,
    selectSession,
    analyzeDocuments,
    createSession,
    runAnalysis,
    clearError,
    updateJournalEntry,
    addJournalEntry,
    deleteJournalEntry,
    setJournalEntryStatus,
    updateFlaggedItem,
    decideFlaggedItem,
    saveSettings,
    removeSession,
    clearAll,
    exportData,
    importData,
    refreshSessions,
    getDocuments,
  };

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}
