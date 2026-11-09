import type {
  AppSettings,
  ProcessingResult,
  ResolveItemRequest,
  ResolveItemResponse,
} from './types';
import { normalizeProcessingResult } from './normalize';
import { relayFailureMessage, type AnalyzeRelayResult } from './analyze-relay';
import { ANALYSIS_POLL_INTERVAL_MS, isFullAnalysisResult, type AnalysisJobStatus } from './analysis-jobs';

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
}

export type AnalyzeRelay = (opts: { data: FormData }) => Promise<AnalyzeRelayResult>;
export type AnalysisJobCheck = (opts: { data: { jobId: string; readToken: string } }) => Promise<AnalysisJobStatus>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait for n8n to post results to the job's return address, up to the configured timeout. */
async function waitForJobResult(job: { id: string; readToken: string }, check: AnalysisJobCheck, deadline: number, timeoutMs: number): Promise<unknown> {
  let failures = 0;
  while (Date.now() < deadline) {
    await sleep(ANALYSIS_POLL_INTERVAL_MS);
    let status: AnalysisJobStatus;
    try {
      status = await check({ data: { jobId: job.id, readToken: job.readToken } });
      failures = 0;
    } catch (err) {
      if (++failures >= 5) throw err;
      continue;
    }
    if (status.status === 'completed') return status.result;
    if (status.status === 'failed') throw new WebhookError(`The n8n workflow reported a failure: ${status.error}`, 0, status.error);
    if (status.status === 'missing') throw new WebhookError('The app lost track of this analysis run. Start the analysis again.', 0, '');
  }
  throw new WebhookTimeoutError(
    `n8n started the analysis but did not send results within ${Math.round(timeoutMs / 1000)} seconds. Check the run in n8n and that its last step posts to callbackUrl, or raise the Request Timeout in Settings.`,
  );
}

/** Send uploaded files to the n8n analyze webhook via the app's server and return the structured result. */
export async function analyzePacket(
  args: AnalyzePacketArgs,
  relay: AnalyzeRelay,
  checkJob: AnalysisJobCheck,
): Promise<ProcessingResult> {
  const timeoutMs = args.timeoutMs ?? 520000;
  const deadline = Date.now() + timeoutMs;
  const form = new FormData();
  form.append('webhookUrl', args.url);
  form.append('timeoutMs', String(timeoutMs));
  form.append('closeSessionId', args.closeSessionId);
  form.append('companyName', args.companyName);
  form.append('accountingPeriod', args.accountingPeriod);
  form.append('monthEndWorkbook', args.monthEndWorkbook);
  form.append('supportingDocuments', args.supportingDocuments);
  form.append('previousFinancialStatements', args.previousFinancialStatements);
  for (const f of args.additionalDocuments ?? []) form.append('additionalDocuments', f);

  // The server enforces the timeout; the browser waits a little longer so the server's answer wins.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    relay({ data: form }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new WebhookTimeoutError(`Request timed out after ${timeoutMs}ms`)),
        timeoutMs + 15000,
      );
    }),
  ]).finally(() => clearTimeout(timer));

  if (!result.ok) {
    throw new WebhookError(
      relayFailureMessage(result),
      result.kind === 'http' ? result.status : 0,
      result.kind === 'http' ? result.body : '',
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(result.body);
  } catch {
    throw new WebhookError(
      `n8n replied, but not with JSON. Check the Respond to Webhook node returns JSON. n8n said: ${result.body.trim().slice(0, 200) || '(empty reply)'}`,
      result.status,
      result.body,
    );
  }
  if (isFullAnalysisResult(json)) return validateProcessingResult(json, args.closeSessionId);
  if (!result.job) {
    throw new WebhookError(
      'n8n replied without the analysis results, and the app could not create a return address for them. Try again.',
      result.status,
      result.body,
    );
  }
  // n8n acknowledged the run; its final step posts the results to callbackUrl.
  const posted = await waitForJobResult(result.job, checkJob, deadline, timeoutMs);
  return validateProcessingResult(posted, args.closeSessionId);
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
