import { describe, expect, it, vi } from 'vitest';
import { callbackBaseUrl, isFullAnalysisResult, parseCallbackPayload } from '@/lib/analysis-jobs';
import { analyzePacket } from '@/lib/webhook';

const full = { closeSessionId: 's1', trialBalanceAccounts: [], proposedJournalEntries: [], flaggedItems: [] };
const file = (n: string) => new File(['x'], n);
const args = {
  url: 'https://kiaitest.app.n8n.cloud/webhook/month-end-analyze-packet', closeSessionId: 's1', companyName: 'Co', accountingPeriod: 'Sep 2026',
  monthEndWorkbook: file('a.xlsx'), supportingDocuments: file('b.pdf'), previousFinancialStatements: file('c.pdf'), timeoutMs: 520000,
};

describe('n8n results posted back later', () => {
  it('accepts the analysis JSON, a one-item array of it, or an error report', () => {
    expect(parseCallbackPayload(full).kind).toBe('result');
    expect(parseCallbackPayload([full]).kind).toBe('result');
    expect(parseCallbackPayload({ error: 'OCR failed' })).toEqual({ kind: 'failure', error: 'OCR failed' });
    expect(parseCallbackPayload({ status: 'started' }).kind).toBe('invalid');
  });

  it('treats an immediate acknowledgement as not-yet-results', () => {
    expect(isFullAnalysisResult({ status: 'started' })).toBe(false);
    expect(isFullAnalysisResult(full)).toBe(true);
  });

  it('gives n8n a reachable return address for preview and live sites', () => {
    expect(callbackBaseUrl('http://localhost:8080/_serverFn/x', 'p1')).toBe('https://project--p1-dev.lovable.app');
    expect(callbackBaseUrl('https://brightstart-creative-spark.lovable.app/_serverFn/x', 'p1')).toBe('https://brightstart-creative-spark.lovable.app');
  });

  it('waits for posted results when n8n replies first', async () => {
    vi.useFakeTimers();
    const relay = vi.fn().mockResolvedValue({ ok: true, status: 200, body: '{"status":"started"}', elapsedMs: 300, job: { id: 'j1', readToken: 't' } });
    const check = vi.fn().mockResolvedValueOnce({ status: 'pending' }).mockResolvedValueOnce({ status: 'completed', result: full });
    const promise = analyzePacket(args, relay, check);
    await vi.advanceTimersByTimeAsync(10000);
    const result = await promise;
    expect(result.closeSessionId).toBe('s1');
    expect(check).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('still accepts results returned directly by a fast workflow', async () => {
    const relay = vi.fn().mockResolvedValue({ ok: true, status: 200, body: JSON.stringify(full), elapsedMs: 300, job: { id: 'j1', readToken: 't' } });
    const check = vi.fn();
    await analyzePacket(args, relay, check);
    expect(check).not.toHaveBeenCalled();
  });

  it('reports a failure n8n posts back', async () => {
    vi.useFakeTimers();
    const relay = vi.fn().mockResolvedValue({ ok: true, status: 200, body: '{}', elapsedMs: 300, job: { id: 'j1', readToken: 't' } });
    const check = vi.fn().mockResolvedValue({ status: 'failed', error: 'OCR failed' });
    const promise = analyzePacket(args, relay, check).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await promise).toContain('OCR failed');
    vi.useRealTimers();
  });
});
