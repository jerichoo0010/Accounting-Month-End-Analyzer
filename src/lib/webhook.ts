import type {
  AppSettings,
  ProcessingResult,
  ResolveItemRequest,
  ResolveItemResponse,
} from './types';
import { normalizeProcessingResult } from './normalize';

export class WebhookError extends Error {
  status: number;
  body: string;
  constructor(message: string, status: number, body: string) {
    super(message);
    this.name = 'WebhookError';
    this.status = status;
    this.body = body;
  }
}

export class WebhookTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookTimeoutError';
  }
}

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      reject(new WebhookTimeoutError(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    fetch(url, { ...init, signal: controller.signal })
      .then((res) => resolve(res))
      .catch((err) => {
        if (err.name === 'AbortError') {
          reject(new WebhookTimeoutError(`Request timed out after ${timeoutMs}ms`));
        } else {
          reject(err);
        }
      })
      .finally(() => clearTimeout(timer));
  });
}

const PUBLISHED_ORIGIN = 'https://brightstart-creative-spark.lovable.app';

/** Build the public callback URL that n8n posts the finished analysis result to. */
export function buildAnalysisCallbackUrl(origin: string, jobId: string): string {
  let base = origin.replace(/\/+$/, '');
  try {
    const parsed = new URL(origin);
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.startsWith('id-preview--') ||
      parsed.hostname.startsWith('preview--') ||
      parsed.hostname === 'lovableproject.com' ||
      parsed.hostname.endsWith('.lovableproject.com')
    ) {
      base = PUBLISHED_ORIGIN;
    }
  } catch {
    base = PUBLISHED_ORIGIN;
  }
  return `${base}/api/public/analysis-callback?jobId=${encodeURIComponent(jobId)}`;
}

export interface AnalysisJobHandle {
  jobId: string;
  callbackUrl: string;
  readToken: string;
}

export interface AnalysisJobPollResult {
  status: 'pending' | 'completed' | 'failed';
  result?: unknown;
  resultJson?: string | null;
  errorMessage?: string | null;
}

export interface AnalysisProgress {
  phase: 'uploading' | 'polling';
  elapsedMs: number;
}

export interface AnalyzePacketArgs {
  url: string;
  closeSessionId: string;
  companyName: string;
  accountingPeriod: string;
  monthEndWorkbook: File;
  supportingDocuments: File;
  previousFinancialStatements: File;
  additionalDocuments?: File[];
  timeoutMs?: number;
  job?: AnalysisJobHandle;
  pollJob?: (jobId: string, readToken: string) => Promise<AnalysisJobPollResult>;
  pollIntervalMs?: number;
  onProgress?: (progress: AnalysisProgress) => void;
}

function isCompleteProcessingPayload(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    Array.isArray(obj['trialBalanceAccounts']) &&
    Array.isArray(obj['proposedJournalEntries']) &&
    Array.isArray(obj['flaggedItems'])
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Send uploaded files to the n8n analyze webhook and return the structured result. */
export async function analyzePacket(
  args: AnalyzePacketArgs,
): Promise<ProcessingResult> {
  const startedAt = Date.now();
  const totalTimeoutMs = args.timeoutMs ?? 300000;
  const pollIntervalMs = args.pollIntervalMs ?? 4000;

  args.onProgress?.({ phase: 'uploading', elapsedMs: 0 });

  const form = new FormData();
  form.append('closeSessionId', args.closeSessionId);
  form.append('companyName', args.companyName);
  form.append('accountingPeriod', args.accountingPeriod);
  form.append('monthEndWorkbook', args.monthEndWorkbook);
  form.append('supportingDocuments', args.supportingDocuments);
  form.append('previousFinancialStatements', args.previousFinancialStatements);
  if (args.additionalDocuments && args.additionalDocuments.length > 0) {
    for (const f of args.additionalDocuments) {
      form.append('additionalDocuments', f);
    }
  }
  if (args.job) {
    form.append('jobId', args.job.jobId);
    form.append('callbackUrl', args.job.callbackUrl);
  }
  // Intentionally do NOT set Content-Type - the browser sets the multipart boundary.
  const res = await fetchWithTimeout(
    args.url,
    { method: 'POST', body: form },
    totalTimeoutMs,
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new WebhookError(
      `Webhook returned status ${res.status}`,
      res.status,
      body,
    );
  }
  const text = await res.text();
  let json: unknown;
  let parsedJson = false;
  if (text.trim().length > 0) {
    try {
      json = JSON.parse(text);
      parsedJson = true;
    } catch {
      parsedJson = false;
    }
  }

  // Backward-compatible synchronous path: if n8n already returned the full result, use it right away.
  if (parsedJson && isCompleteProcessingPayload(json)) {
    return validateProcessingResult(json, args.closeSessionId);
  }

  // Asynchronous check-back path: n8n accepted the upload immediately and will POST the result to callbackUrl.
  if (args.job && args.pollJob) {
    let consecutiveErrors = 0;
    while (true) {
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs >= totalTimeoutMs) {
        throw new WebhookTimeoutError(
          `Analysis did not finish within ${totalTimeoutMs}ms. Check that n8n sends its final result to callbackUrl.`,
        );
      }
      args.onProgress?.({ phase: 'polling', elapsedMs });

      let jobStatus: AnalysisJobPollResult;
      try {
        jobStatus = await args.pollJob(args.job.jobId, args.job.readToken);
        consecutiveErrors = 0;
      } catch (err) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 3) {
          throw err;
        }
        const remainingMs = totalTimeoutMs - (Date.now() - startedAt);
        if (remainingMs <= 0) {
          throw new WebhookTimeoutError(
            `Analysis did not finish within ${totalTimeoutMs}ms. Check that n8n sends its final result to callbackUrl.`,
          );
        }
        await delay(Math.min(pollIntervalMs, remainingMs));
        continue;
      }

      if (jobStatus.status === 'completed') {
        let rawResult: unknown = jobStatus.result;
        if (rawResult === undefined && typeof jobStatus.resultJson === 'string') {
          rawResult = JSON.parse(jobStatus.resultJson);
        }
        return validateProcessingResult(rawResult, args.closeSessionId);
      }
      if (jobStatus.status === 'failed') {
        throw new Error(
          jobStatus.errorMessage || 'The n8n workflow reported an analysis error.',
        );
      }

      const remainingMs = totalTimeoutMs - (Date.now() - startedAt);
      if (remainingMs <= 0) {
        throw new WebhookTimeoutError(
          `Analysis did not finish within ${totalTimeoutMs}ms. Check that n8n sends its final result to callbackUrl.`,
        );
      }
      await delay(Math.min(pollIntervalMs, remainingMs));
    }
  }

  if (!parsedJson) {
    throw new WebhookError(
      'Webhook returned a non-JSON response',
      res.status,
      text,
    );
  }
  return validateProcessingResult(json, args.closeSessionId);
}

/** Validate and normalize the webhook response into a ProcessingResult. */
export function validateProcessingResult(
  raw: unknown,
  expectedSessionId: string,
): ProcessingResult {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid response: expected a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  const errors: string[] = [];
  const str = (v: unknown, d = ''): string =>
    typeof v === 'string' ? v : d;

  if (typeof obj.closeSessionId !== 'string') {
    errors.push('missing closeSessionId');
  }
  if (!Array.isArray(obj.trialBalanceAccounts)) {
    errors.push('trialBalanceAccounts must be an array');
  }
  if (!Array.isArray(obj.proposedJournalEntries)) {
    errors.push('proposedJournalEntries must be an array');
  }
  if (!Array.isArray(obj.flaggedItems)) {
    errors.push('flaggedItems must be an array');
  }
  if (errors.length > 0) {
    throw new Error(`Invalid AI response: ${errors.join('; ')}`);
  }

  return normalizeProcessingResult(obj, str(obj.closeSessionId) || expectedSessionId);
}

/** Call the resolve-item webhook for AI follow-up on a flagged item. */
export async function resolveItem(
  settings: AppSettings,
  req: ResolveItemRequest,
): Promise<ResolveItemResponse> {
  const res = await fetchWithTimeout(
    settings.resolveWebhookUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    },
    settings.requestTimeoutMs,
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new WebhookError(
      `Resolve webhook returned status ${res.status}`,
      res.status,
      body,
    );
  }
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new WebhookError(
      'Resolve webhook returned a non-JSON response',
      res.status,
      text,
    );
  }
  const obj = (json ?? {}) as Record<string, unknown>;
  return {
    explanation: typeof obj.explanation === 'string' ? obj.explanation : '',
    recommendedChanges: Array.isArray(obj.recommendedChanges)
      ? (obj.recommendedChanges as string[])
      : [],
    proposedJournalEntries: Array.isArray(obj.proposedJournalEntries)
      ? (obj.proposedJournalEntries as ResolveItemResponse['proposedJournalEntries'])
      : [],
    remainingQuestions: Array.isArray(obj.remainingQuestions)
      ? (obj.remainingQuestions as string[])
      : [],
  };
}
