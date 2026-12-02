import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  analyzePacket,
  buildAnalysisCallbackUrl,
  WebhookTimeoutError,
} from '@/lib/webhook';

const VALID_RESULT = {
  closeSessionId: 'session-1',
  trialBalanceAccounts: [],
  proposedJournalEntries: [],
  flaggedItems: [],
};

function makeFile(name: string): File {
  return new File(['hello'], name, { type: 'text/plain' });
}

function baseArgs() {
  return {
    url: 'https://kiaitest.app.n8n.cloud/webhook/month-end-analyze-packet',
    closeSessionId: 'session-1',
    companyName: 'Greenline Landscape Co., LLC',
    accountingPeriod: '2026-09',
    monthEndWorkbook: makeFile('wb.xlsx'),
    supportingDocuments: makeFile('docs.pdf'),
    previousFinancialStatements: makeFile('prev.pdf'),
  };
}

describe('async analysis check-back flow', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the published callback origin when running from preview or localhost', () => {
    expect(
      buildAnalysisCallbackUrl(
        'https://id-preview--ae9ad992-cb39-40bd-bd3b-b8c1cce10157.lovable.app',
        'job-123',
      ),
    ).toBe(
      'https://brightstart-creative-spark.lovable.app/api/public/analysis-callback?jobId=job-123',
    );
    expect(
      buildAnalysisCallbackUrl(
        'https://ae9ad992-cb39-40bd-bd3b-b8c1cce10157.lovableproject.com',
        'job-789',
      ),
    ).toBe(
      'https://brightstart-creative-spark.lovable.app/api/public/analysis-callback?jobId=job-789',
    );
    expect(
      buildAnalysisCallbackUrl('https://custom.example.com', 'job-456'),
    ).toBe('https://custom.example.com/api/public/analysis-callback?jobId=job-456');
  });

  it('accepts an immediate full result synchronously without polling', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(VALID_RESULT), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const pollJob = vi.fn();

    const res = await analyzePacket({
      ...baseArgs(),
      job: {
        jobId: 'job-1',
        callbackUrl: 'https://brightstart-creative-spark.lovable.app/api/public/analysis-callback?jobId=job-1',
        readToken: 'read-token',
      },
      pollJob,
      pollIntervalMs: 5,
    });

    expect(res.closeSessionId).toBe('session-1');
    expect(pollJob).not.toHaveBeenCalled();
  });

  it('polls until n8n posts the result when the webhook responds immediately', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Workflow was started' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pollJob = vi
      .fn()
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'completed', result: VALID_RESULT });

    const phases: string[] = [];
    const res = await analyzePacket({
      ...baseArgs(),
      job: {
        jobId: 'job-2',
        callbackUrl: 'https://brightstart-creative-spark.lovable.app/api/public/analysis-callback?jobId=job-2',
        readToken: 'read-token-2',
      },
      pollJob,
      pollIntervalMs: 5,
      onProgress: (p) => phases.push(p.phase),
    });

    expect(res.closeSessionId).toBe('session-1');
    expect(pollJob).toHaveBeenCalledTimes(2);
    expect(pollJob).toHaveBeenCalledWith('job-2', 'read-token-2');
    expect(phases).toContain('uploading');
    expect(phases).toContain('polling');

    const sentForm = fetchMock.mock.calls[0]?.[1]?.body as FormData;
    expect(sentForm.get('jobId')).toBe('job-2');
    expect(sentForm.get('callbackToken')).toBeNull();
    expect(sentForm.get('callbackUrl')).toContain('/api/public/analysis-callback?jobId=job-2');
  });

  it('surfaces an error immediately when n8n reports failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('', { status: 202 })),
    );
    const pollJob = vi.fn().mockResolvedValue({
      status: 'failed',
      errorMessage: 'Workbook missing Trial Balance sheet',
    });

    await expect(
      analyzePacket({
        ...baseArgs(),
        job: {
          jobId: 'job-3',
          callbackUrl: 'https://brightstart-creative-spark.lovable.app/api/public/analysis-callback?jobId=job-3',
          readToken: 'read-token-3',
        },
        pollJob,
        pollIntervalMs: 5,
      }),
    ).rejects.toThrow('Workbook missing Trial Balance sheet');
  });

  it('throws WebhookTimeoutError if polling exceeds timeoutMs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: 'Workflow was started' }), { status: 200 }),
      ),
    );
    const pollJob = vi.fn().mockResolvedValue({ status: 'pending' });

    await expect(
      analyzePacket({
        ...baseArgs(),
        timeoutMs: 30,
        job: {
          jobId: 'job-4',
          callbackUrl: 'https://brightstart-creative-spark.lovable.app/api/public/analysis-callback?jobId=job-4',
          readToken: 'read-token-4',
        },
        pollJob,
        pollIntervalMs: 10,
      }),
    ).rejects.toBeInstanceOf(WebhookTimeoutError);
  });
});