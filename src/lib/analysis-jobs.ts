/** Browser-safe rules for the n8n "reply first, send results later" hand-off. */

export const ANALYSIS_POLL_INTERVAL_MS = 5000;
export const MAX_CALLBACK_BYTES = 10 * 1024 * 1024;

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type AnalysisJobStatus =
  | { status: 'pending' }
  | { status: 'completed'; result: JsonValue }
  | { status: 'failed'; error: string }
  | { status: 'missing' };

/** True when n8n already replied with the full analysis instead of an acknowledgement. */
export function isFullAnalysisResult(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return Array.isArray(obj.trialBalanceAccounts) && Array.isArray(obj.proposedJournalEntries) && Array.isArray(obj.flaggedItems);
}

export type CallbackPayload =
  | { kind: 'result'; result: Record<string, unknown> }
  | { kind: 'failure'; error: string }
  | { kind: 'invalid'; reason: string };

/** Accept the analysis JSON (optionally wrapped in a one-item array) or an explicit { error } report. */
export function parseCallbackPayload(raw: unknown): CallbackPayload {
  const value = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
  if (isFullAnalysisResult(value)) return { kind: 'result', result: value as Record<string, unknown> };
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const error = (value as Record<string, unknown>).error;
    if (typeof error === 'string' && error.trim()) return { kind: 'failure', error: error.trim().slice(0, 2000) };
  }
  return {
    kind: 'invalid',
    reason: 'Expected the analysis JSON with trialBalanceAccounts, proposedJournalEntries and flaggedItems arrays, or { "error": "..." }.',
  };
}

/** Where n8n should post results: preview builds use the stable preview address, live sites their own origin. */
export function callbackBaseUrl(requestUrl: string, projectId: string, override?: string): string {
  if (override?.trim()) return override.trim().replace(/\/+$/, '');
  const url = new URL(requestUrl);
  const host = url.hostname;
  const isPreview =
    host === 'localhost' || host.startsWith('127.') || host.startsWith('id-preview--') ||
    host.endsWith('-dev.lovable.app') || host.endsWith('.lovableproject.com') || url.protocol !== 'https:';
  return isPreview ? `https://project--${projectId}-dev.lovable.app` : url.origin;
}
