import { describe, expect, it } from 'vitest';
import { clampRelayTimeout, relayFailureMessage, webhookUrlError } from '@/lib/analyze-relay';

describe('analysis relay', () => {
  it('accepts the configured n8n cloud webhook', () => {
    expect(webhookUrlError('https://kiaitest.app.n8n.cloud/webhook/month-end-analyze-packet')).toBeNull();
  });
  it('refuses non-https, local, numeric and non-webhook addresses', () => {
    expect(webhookUrlError('http://kiaitest.app.n8n.cloud/webhook/x')).not.toBeNull();
    expect(webhookUrlError('https://localhost/webhook/x')).not.toBeNull();
    expect(webhookUrlError('https://169.254.169.254/webhook/x')).not.toBeNull();
    expect(webhookUrlError('https://kiaitest.app.n8n.cloud/api/v1/workflows')).not.toBeNull();
  });
  it('uses the requested 520000ms timeout and caps extremes', () => {
    expect(clampRelayTimeout(520000)).toBe(520000);
    expect(clampRelayTimeout(5_000_000)).toBe(900000);
    expect(clampRelayTimeout(1)).toBe(10000);
  });
  it('explains the hosting cut-off instead of a bare fetch failure', () => {
    const msg = relayFailureMessage({ ok: false, kind: 'http', status: 524, body: '', elapsedMs: 100000 });
    expect(msg).toContain('status 524');
    expect(msg).toContain('100 seconds');
  });
  it('shows what n8n said when the workflow errors', () => {
    const msg = relayFailureMessage({ ok: false, kind: 'http', status: 500, body: '{"message":"Error in workflow"}', elapsedMs: 3000 });
    expect(msg).toContain('Error in workflow');
  });
});
