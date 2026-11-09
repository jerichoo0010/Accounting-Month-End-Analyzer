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

/** Send uploaded files to the n8n analyze webhook and return the structured result. */
export async function analyzePacket(
  args: AnalyzePacketArgs,
): Promise<ProcessingResult> {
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
  // Intentionally do NOT set Content-Type - the browser sets the multipart boundary.
  const res = await fetchWithTimeout(
    args.url,
    { method: 'POST', body: form },
    args.timeoutMs ?? 520000,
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
  try {
    json = JSON.parse(text);
  } catch {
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
