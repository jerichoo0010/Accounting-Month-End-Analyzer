import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { MAX_CALLBACK_BYTES, parseCallbackPayload } from '@/lib/analysis-jobs';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** n8n posts the finished analysis here. Each job accepts one delivery, authorised by its own secret token. */
export const Route = createFileRoute('/api/public/analysis-callback/$jobId')({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const jobId = z.string().uuid().safeParse(params.jobId);
        if (!jobId.success) return json({ ok: false, error: 'Unknown analysis job.' }, 404);
        const url = new URL(request.url);
        const token = request.headers.get('x-callback-token') ?? url.searchParams.get('token');

        const length = Number(request.headers.get('content-length') ?? 0);
        if (length > MAX_CALLBACK_BYTES) return json({ ok: false, error: 'Payload too large.' }, 413);

        const { tokenMatches } = await import('@/lib/analysis-jobs.server');
        const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
        const { data: job, error } = await supabaseAdmin
          .from('analysis_jobs')
          .select('status, callback_token_hash')
          .eq('id', jobId.data)
          .maybeSingle();
        if (error) {
          console.error('[analysis-callback] lookup failed', error.message);
          return json({ ok: false, error: 'Temporarily unavailable.' }, 503);
        }
        if (!job || !(await tokenMatches(token, job.callback_token_hash))) {
          return json({ ok: false, error: 'Unknown analysis job or wrong token.' }, 401);
        }
        if (job.status !== 'pending') return json({ ok: false, error: 'Results for this job were already received.' }, 409);

        const text = await request.text();
        if (text.length > MAX_CALLBACK_BYTES) return json({ ok: false, error: 'Payload too large.' }, 413);
        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          return json({ ok: false, error: 'Body must be JSON.' }, 400);
        }
        const payload = parseCallbackPayload(raw);
        if (payload.kind === 'invalid') return json({ ok: false, error: payload.reason }, 422);

        const update =
          payload.kind === 'result'
            ? { status: 'completed', result: payload.result as never, completed_at: new Date().toISOString() }
            : { status: 'failed', error_message: payload.error, completed_at: new Date().toISOString() };
        const { data: updated, error: updateError } = await supabaseAdmin
          .from('analysis_jobs')
          .update(update)
          .eq('id', jobId.data)
          .eq('status', 'pending')
          .select('id');
        if (updateError) {
          console.error('[analysis-callback] save failed', updateError.message);
          return json({ ok: false, error: 'Could not save results. Retry.' }, 503);
        }
        if (!updated?.length) return json({ ok: false, error: 'Results for this job were already received.' }, 409);
        return json({ ok: true, status: update.status });
      },
    },
  },
});
