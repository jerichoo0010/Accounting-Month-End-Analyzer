import { createServerFn } from '@tanstack/react-start';
import { clampRelayTimeout, webhookUrlError, type AnalyzeRelayResult } from './analyze-relay';
import { callbackBaseUrl } from './analysis-jobs';

const FALLBACK_PROJECT_ID = 'ae9ad992-cb39-40bd-bd3b-b8c1cce10157';
const JOB_RETENTION_MS = 24 * 60 * 60 * 1000;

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

    // Give n8n a private return address so long workflows can reply first and post results later.
    let job: { id: string; readToken: string } | null = null;
    try {
      const { randomToken, hashToken } = await import('./analysis-jobs.server');
      const { getEnv } = await import('./auth.server');
      const { getRequest } = await import('@tanstack/react-start/server');
      const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
      const callbackToken = randomToken();
      const readToken = randomToken();
      await supabaseAdmin.from('analysis_jobs').delete().lt('created_at', new Date(Date.now() - JOB_RETENTION_MS).toISOString());
      const { data: row, error } = await supabaseAdmin
        .from('analysis_jobs')
        .insert({
          close_session_id: String(data.get('closeSessionId') ?? '').slice(0, 200),
          callback_token_hash: await hashToken(callbackToken),
          read_token_hash: await hashToken(readToken),
        })
        .select('id')
        .single();
      if (error || !row) throw new Error(error?.message ?? 'no job row');
      const env = await getEnv();
      const base = callbackBaseUrl(getRequest().url, env['__LOVABLE_PROJECT_ID'] ?? FALLBACK_PROJECT_ID, process.env['ANALYSIS_CALLBACK_BASE_URL']);
      forward.append('analysisJobId', row.id);
      forward.append('callbackUrl', `${base}/api/public/analysis-callback/${row.id}?token=${callbackToken}`);
      forward.append('callbackToken', callbackToken);
      job = { id: row.id, readToken };
    } catch (err) {
      console.error('[analyze-relay] could not create a results address; n8n must reply with results directly', err);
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
      return { ok: true, status: res.status, body, elapsedMs, job };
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
