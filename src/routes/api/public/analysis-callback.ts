import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import type { Json } from '@/integrations/supabase/types';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Callback-Token',
};

const uuidSchema = z.string().uuid();

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: CORS_HEADERS });
}

function unwrapPayload(raw: unknown): Record<string, unknown> | null {
  let current: unknown = raw;
  if (Array.isArray(current) && current.length === 1) {
    current = current[0];
  }
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    return null;
  }
  return current as Record<string, unknown>;
}

export const Route = createFileRoute('/api/public/analysis-callback')({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS_HEADERS }),
      POST: async ({ request }) => {
        const [{ extractCallbackToken, sha256Hex, timingSafeEqualStr }, { supabaseAdmin }] =
          await Promise.all([
            import('@/lib/analysis-jobs.server'),
            import('@/integrations/supabase/client.server'),
          ]);

        const token = extractCallbackToken(request);
        if (!token) {
          return jsonResponse({ error: 'Missing Authorization bearer token.' }, 401);
        }

        let parsedBody: unknown;
        try {
          parsedBody = await request.json();
        } catch {
          return jsonResponse({ error: 'Request body must be valid JSON.' }, 400);
        }

        const payload = unwrapPayload(parsedBody);
        if (!payload) {
          return jsonResponse({ error: 'Request body must be a JSON object.' }, 400);
        }

        const url = new URL(request.url);
        const rawJobId =
          url.searchParams.get('jobId') ??
          (typeof payload['jobId'] === 'string' ? payload['jobId'] : null);
        const jobIdResult = uuidSchema.safeParse(rawJobId);
        if (!jobIdResult.success) {
          return jsonResponse({ error: 'Missing or invalid jobId.' }, 400);
        }
        const jobId = jobIdResult.data;

        const { data: job, error: fetchError } = await supabaseAdmin
          .from('analysis_jobs')
          .select('id, status, callback_token_hash')
          .eq('id', jobId)
          .maybeSingle();

        if (fetchError) {
          console.error('Callback lookup failed:', fetchError);
          return jsonResponse({ error: 'Database lookup failed.' }, 500);
        }
        if (!job) {
          return jsonResponse({ error: 'Unauthorized.' }, 401);
        }

        const providedHash = await sha256Hex(token);
        if (!timingSafeEqualStr(job.callback_token_hash, providedHash)) {
          return jsonResponse({ error: 'Unauthorized.' }, 401);
        }

        const explicitError =
          typeof payload['error'] === 'string' && payload['error'].trim()
            ? payload['error'].trim()
            : payload['status'] === 'failed' && typeof payload['errorMessage'] === 'string'
              ? payload['errorMessage'].trim()
              : null;

        const completedAt = new Date().toISOString();

        if (explicitError) {
          const { error: updateError } = await supabaseAdmin
            .from('analysis_jobs')
            .update({
              status: 'failed',
              error_message: explicitError.slice(0, 2000),
              completed_at: completedAt,
            })
            .eq('id', jobId);

          if (updateError) {
            console.error('Failed to record callback error:', updateError);
            return jsonResponse({ error: 'Could not save failure status.' }, 500);
          }
          return jsonResponse({ ok: true, jobId, status: 'failed' });
        }

        const resultBody =
          payload['result'] &&
          typeof payload['result'] === 'object' &&
          !Array.isArray(payload['result']) &&
          Array.isArray((payload['result'] as Record<string, unknown>)['trialBalanceAccounts'])
            ? payload['result']
            : payload;

        const { error: updateError } = await supabaseAdmin
          .from('analysis_jobs')
          .update({
            status: 'completed',
            result: resultBody as Json,
            error_message: null,
            completed_at: completedAt,
          })
          .eq('id', jobId);

        if (updateError) {
          console.error('Failed to save callback result:', updateError);
          return jsonResponse({ error: 'Could not save analysis result.' }, 500);
        }

        return jsonResponse({ ok: true, jobId, status: 'completed' });
      },
    },
  },
});