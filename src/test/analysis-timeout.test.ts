import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '@/lib/db';

// The n8n analysis workflow for Greenline Landscape Co. finishes in more than two
// minutes, so the app must not give up before then.
describe('Analysis request wait time', () => {
  it('waits five minutes by default so a slow workflow is not cut off', () => {
    expect(DEFAULT_SETTINGS.requestTimeoutMs).toBe(300000);
  });

  it('waits at least three minutes, never the old two-minute limit', () => {
    expect(DEFAULT_SETTINGS.requestTimeoutMs).toBeGreaterThanOrEqual(180000);
    expect(DEFAULT_SETTINGS.requestTimeoutMs).not.toBe(120000);
  });
});
