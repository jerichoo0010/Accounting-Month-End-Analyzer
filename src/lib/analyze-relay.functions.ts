import { createServerFn } from '@tanstack/react-start';
import { clampRelayTimeout, webhookUrlError, type AnalyzeRelayResult } from './analyze-relay';

const CONTROL_FIELDS = new Set(['webhookUrl', 'timeoutMs']);

/**
 * Forward the analysis upload to n8n from the server, so n8n error replies are never
 * hidden by browser cross-site rules and the app always sees the real status.
 */
export const relayAnalyzePacket = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) => {
    if (!(input instanceof FormData)) throw new Error('Expected form data.');
    return input;
  })
  .handler(async ({ data }): Promise<AnalyzeRelayResult> => {
    const started = Date.now();
    const url = String(data.get('webhookUrl') ?? '');
    const urlError = webhookUrlError(url);
    if (urlError) return { ok: false, kind: 'config', message: urlError, elapsedMs: 0 };
    const timeoutMs = clampRelayTimeout(data.get('timeoutMs'));

    const forward = new FormData();
    for (const [key, value] of data.entries()) {
      if (!CONTROL_FIELDS.has(key)) forward.append(key, value);
    }

    try {
      const res = await fetch(url.trim(), {
        method: 'POST',
        body: forward,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await res.text();
      const elapsedMs = Date.now() - started;
      if (!res.ok) {
        console.error(`[analyze-relay] n8n returned ${res.status} after ${elapsedMs}ms: ${body.slice(0, 500)}`);
        return { ok: false, kind: 'http', status: res.status, body: body.slice(0, 4000), elapsedMs };
      }
      return { ok: true, status: res.status, body, elapsedMs };
    } catch (err) {
      const elapsedMs = Date.now() - started;
      const name = err instanceof Error ? err.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        console.error(`[analyze-relay] n8n timed out after ${elapsedMs}ms`);
        return { ok: false, kind: 'timeout', message: 'timeout', elapsedMs };
      }
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[analyze-relay] n8n request failed after ${elapsedMs}ms: ${message}`);
      return { ok: false, kind: 'network', message, elapsedMs };
    }
  });
