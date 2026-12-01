
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  FileText,
  Files,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  Paperclip,
  Sparkles,
} from 'lucide-react';
import { useSession } from '@/components/session-provider';
import { useAppNavigation, type SessionTab } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
} from '@/components/ui/card';
import { formatBytes } from '@/lib/money';
import { cn } from '@/lib/utils';
import type { CloseSession, UploadedDocument } from '@/lib/types';

interface UploadSlot {
  key: 'month_end_workbook' | 'supporting_documents' | 'previous_financial_statements';
  title: string;
  description: string;
  accept: string;
  icon: React.ElementType;
  required: boolean;
  file: File | null;
  error: string | null;
}

const ACCEPTED_ADDITIONAL =
  '.pdf,.xlsx,.xls,.csv,.txt,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain,text/csv';

function Dropzone({
  slot,
  onFile,
  onRemove,
  disabled,
}: {
  slot: UploadSlot;
  onFile: (key: UploadSlot['key'], file: File) => void;
  onRemove: (key: UploadSlot['key']) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const Icon = slot.icon;

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      if (disabled) return;
      const file = e.dataTransfer.files?.[0];
      if (file) onFile(slot.key, file);
    },
    [onFile, slot.key, disabled],
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
      className={cn(
        'group relative cursor-pointer rounded-lg border-2 border-dashed p-4 transition-colors',
        disabled && 'cursor-not-allowed opacity-60',
        dragging
          ? 'border-blue-500 bg-blue-50/50'
          : slot.file
            ? 'border-emerald-300 bg-emerald-50/30'
            : slot.error
              ? 'border-red-300 bg-red-50/30'
              : 'border-border hover:border-blue-400 hover:bg-muted/40',
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept={slot.accept}
        className="hidden"
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(slot.key, file);
          e.target.value = '';
        }}
      />
      {slot.file ? (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
            <Icon className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-foreground">
              {slot.file.name}
            </p>
            <p className="text-xs text-muted-foreground">
              {formatBytes(slot.file.size)}
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-3 w-3" /> Ready
          </span>
          {!disabled && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRemove(slot.key);
              }}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Remove file"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-center text-center">
          <div
            className={cn(
              'mb-2 flex h-9 w-9 items-center justify-center rounded-lg',
              dragging ? 'bg-blue-100 text-blue-600' : 'bg-muted text-muted-foreground',
            )}
          >
            <Upload className="h-4.5 w-4.5" />
          </div>
          <p className="text-sm font-medium text-foreground">{slot.title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{slot.description}</p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {slot.required ? 'Required' : 'Optional'} ·{' '}
            {slot.accept.includes('pdf') ? 'PDF' : 'Excel'}
          </p>
        </div>
      )}
      {slot.error && (
        <div className="mt-2 flex items-center gap-1.5 rounded bg-red-50 px-2 py-1 text-xs text-red-700">
          <AlertCircle className="h-3.5 w-3.5" />
          {slot.error}
        </div>
      )}
    </div>
  );
}

const EMPTY_SLOTS: UploadSlot[] = [
  {
    key: 'month_end_workbook',
    title: 'Month-End Workbook',
    description: 'Trial balance, payroll, insurance, and asset schedules',
    accept: '.xlsx,.xls,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    icon: FileSpreadsheet,
    required: true,
    file: null,
    error: null,
  },
  {
    key: 'supporting_documents',
    title: 'Supporting Documents',
    description: 'Bank statements, invoices, client correspondence',
    accept: '.pdf,application/pdf',
    icon: FileText,
    required: true,
    file: null,
    error: null,
  },
  {
    key: 'previous_financial_statements',
    title: 'Previous Financial Statements',
    description: 'Prior-period balances, comparatives, and formatting',
    accept: '.pdf,application/pdf',
    icon: Files,
    required: true,
    file: null,
    error: null,
  },
];

export function DocumentsTab({ session }: { session: CloseSession }) {
  const { runAnalysis, error, settings, getDocuments, clearError, analysisProgress } = useSession();
  const { setTab } = useAppNavigation();
  const [slots, setSlots] = useState<UploadSlot[]>(EMPTY_SLOTS);
  const [additional, setAdditional] = useState<File[]>([]);
  const [additionalError, setAdditionalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [storedDocs, setStoredDocs] = useState<UploadedDocument[]>([]);
  const addInputRef = useRef<HTMLInputElement>(null);

  const hasResult = !!session.result;
  const isProcessing = session.status === 'Processing';
  const isFailed = session.status === 'Failed';

  // Load previously stored documents.
  useEffect(() => {
    void (async () => {
      const docs = await getDocuments(session.id);
      setStoredDocs(docs);
    })();
  }, [session.id, session.documentIds, getDocuments]);

  // Pre-fill slot file info from stored documents so the user sees what was uploaded.
  useEffect(() => {
    if (storedDocs.length === 0) return;
    setSlots((prev) =>
      prev.map((s) => {
        const doc = storedDocs.find(
          (d) => d.category === s.key,
        );
        if (doc && !s.file) {
          // We don't have the original File object back from IndexedDB easily,
          // but we reconstruct a File from the blob.
          const file = new File([doc.blob], doc.fileName, { type: doc.mimeType });
          return { ...s, file, error: null };
        }
        return s;
      }),
    );
  }, [storedDocs]);

  const handleFile = (key: UploadSlot['key'], file: File) => {
    setSlots((prev) =>
      prev.map((s) => {
        if (s.key !== key) return s;
        const ext = file.name.split('.').pop()?.toLowerCase();
        let err: string | null = null;
        if (key === 'month_end_workbook' && !['xlsx', 'xls'].includes(ext ?? '')) {
          err = 'Only .xlsx and .xls files are accepted.';
        } else if (
          (key === 'supporting_documents' || key === 'previous_financial_statements') &&
          ext !== 'pdf'
        ) {
          err = 'Only PDF files are accepted.';
        }
        return { ...s, file: err ? null : file, error: err };
      }),
    );
  };

  const handleRemove = (key: UploadSlot['key']) => {
    setSlots((prev) =>
      prev.map((s) => (s.key === key ? { ...s, file: null, error: null } : s)),
    );
  };

  const handleAdditional = (files: FileList) => {
    setAdditionalError(null);
    const valid: File[] = [];
    for (const f of Array.from(files)) {
      const ext = f.name.split('.').pop()?.toLowerCase();
      if (!['pdf', 'xlsx', 'xls', 'csv', 'txt'].includes(ext ?? '')) {
        setAdditionalError(`"${f.name}" was skipped: unsupported file type.`);
        continue;
      }
      valid.push(f);
    }
    setAdditional((prev) => [...prev, ...valid]);
  };

  const removeAdditional = (idx: number) => {
    setAdditional((prev) => prev.filter((_, i) => i !== idx));
  };

  const allRequiredFilled = slots.every((s) => s.file);
  const hasErrors = slots.some((s) => s.error);

  const handleAnalyze = async () => {
    setLocalError(null);
    clearError();
    if (!allRequiredFilled) {
      setLocalError('Please upload all required documents.');
      return;
    }
    if (hasErrors) {
      setLocalError('Please fix the file validation errors before continuing.');
      return;
    }
    setSubmitting(true);
    try {
      await runAnalysis({
        sessionId: session.id,
        companyName: session.companyName,
        accountingPeriod: session.accountingPeriod,
        monthEndWorkbook: slots[0].file!,
        supportingDocuments: slots[1].file!,
        previousFinancialStatements: slots[2].file!,
        additionalDocuments: additional,
      });
      setTab('journal-entries');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Analysis failed. See Settings for webhook configuration.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = () => {
    setLocalError(null);
    clearError();
  };

  const webhookConfigured =
    !settings.analyzeWebhookUrl.includes('YOUR-N8N-DOMAIN');

  const goToTab = (tab: SessionTab) => setTab(tab);

  return (
    <div className="space-y-5">
      {/* Processing status */}
      {isProcessing && (
        <div className="flex items-center gap-3 rounded-lg border border-blue-200 bg-blue-50/50 px-4 py-3 text-sm">
          <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
          <div>
            <p className="font-medium text-blue-900">
              {analysisProgress?.phase === 'polling'
                ? 'Workflow running in n8n — checking back for results…'
                : 'Processing documents with AI…'}
            </p>
            <p className="text-blue-700">
              {analysisProgress?.phase === 'polling'
                ? `Files were received by n8n. Checking every few seconds (${Math.max(1, Math.round(analysisProgress.elapsedMs / 1000))}s elapsed).`
                : 'Files have been saved locally and sent to the webhook. This may take a few minutes.'}
            </p>
          </div>
        </div>
      )}

      {/* Failed status */}
      {isFailed && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="flex-1">
              <p className="font-medium">Analysis failed</p>
              <p className="mt-0.5">{session.lastError ?? localError ?? error}</p>
              <Button variant="outline" size="sm" className="mt-2" onClick={handleRetry}>
                Retry
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Already analyzed — show result banner */}
      {hasResult && !isProcessing && (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50/50 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-emerald-800">
            <CheckCircle2 className="h-5 w-5" />
            <div>
              <p className="font-medium">Analysis complete</p>
              <p className="text-emerald-700">
                {session.result?.trialBalanceAccounts.length ?? 0} accounts extracted ·{' '}
                {session.result?.proposedJournalEntries.length ?? 0} entries proposed ·{' '}
                {session.result?.flaggedItems.length ?? 0} items flagged
              </p>
            </div>
          </div>
          <Button size="sm" onClick={() => goToTab('journal-entries')}>
            Go to Journal Entries
            <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      )}

      {!webhookConfigured && !hasResult && !isProcessing && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-medium">Webhook URL not configured</p>
            <p className="mt-0.5">
              The n8n analyze webhook still has the placeholder URL. Update it in
              Settings before running analysis.
            </p>
          </div>
        </div>
      )}

      {/* Upload slots */}
      <div className="grid gap-4 lg:grid-cols-3">
        {slots.map((slot) => (
          <Dropzone
            key={slot.key}
            slot={slot}
            onFile={handleFile}
            onRemove={handleRemove}
            disabled={isProcessing || submitting}
          />
        ))}
      </div>

      {/* Additional attachments */}
      <div className="space-y-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Paperclip className="h-4 w-4" />
          Additional Attachments (optional)
        </span>
        <div
          onClick={() => !isProcessing && !submitting && addInputRef.current?.click()}
          className={cn(
            'cursor-pointer rounded-lg border border-dashed border-border p-3 text-center text-sm text-muted-foreground transition-colors hover:border-blue-400 hover:bg-muted/40',
            (isProcessing || submitting) && 'cursor-not-allowed opacity-60',
          )}
        >
          Click to add PDF, spreadsheet, CSV, or text files
        </div>
        <input
          ref={addInputRef}
          type="file"
          multiple
          accept={ACCEPTED_ADDITIONAL}
          className="hidden"
          disabled={isProcessing || submitting}
          onChange={(e) => {
            if (e.target.files) handleAdditional(e.target.files);
            e.target.value = '';
          }}
        />
        {additionalError && (
          <p className="flex items-center gap-1.5 text-xs text-red-600">
            <AlertCircle className="h-3.5 w-3.5" />
            {additionalError}
          </p>
        )}
        {additional.length > 0 && (
          <ul className="space-y-1.5">
            {additional.map((f, i) => (
              <li
                key={i}
                className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm"
              >
                <FileText className="h-4 w-4 text-muted-foreground" />
                <span className="flex-1 truncate">{f.name}</span>
                <span className="text-xs text-muted-foreground">
                  {formatBytes(f.size)}
                </span>
                <button
                  onClick={() => removeAdditional(i)}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Stored documents list */}
      {storedDocs.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Uploaded Documents
          </p>
          <ul className="space-y-1.5">
            {storedDocs.map((doc) => (
              <li
                key={doc.id}
                className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm"
              >
                {doc.category === 'month_end_workbook' ? (
                  <FileSpreadsheet className="h-4 w-4 text-blue-600" />
                ) : (
                  <FileText className="h-4 w-4 text-muted-foreground" />
                )}
                <span className="flex-1 truncate font-medium">{doc.fileName}</span>
                <span className="text-xs capitalize text-muted-foreground">
                  {doc.category.replace(/_/g, ' ')}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatBytes(doc.sizeBytes)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Analyze button */}
      <Card>
        <CardContent className="flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <p className="font-medium text-foreground">Analyze Documents</p>
              <p className="text-sm text-muted-foreground">
                Sends your files to the n8n workflow and returns proposed adjusting entries.
              </p>
            </div>
          </div>
          <Button
            onClick={handleAnalyze}
            disabled={submitting || isProcessing || !allRequiredFilled || hasErrors}
            className="w-full sm:w-auto"
          >
            {submitting || isProcessing ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Analyzing…
              </>
            ) : (
              <>
                <ArrowRight className="mr-2 h-4 w-4" />
                {hasResult ? 'Re-Analyze Documents' : 'Analyze Documents'}
              </>
            )}
          </Button>
        </CardContent>
      </Card>

      {(localError || (error && isFailed)) && !isFailed && (
        <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-medium">Analysis failed</p>
            <p className="mt-0.5">{localError || error}</p>
          </div>
        </div>
      )}
    </div>
  );
}
