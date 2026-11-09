import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import type { AnalysisJobStatus, JsonValue } from './analysis-jobs';

/** Report whether n8n has posted results for this job; only the browser holding the job's read secret may ask. */
export const getAnalysisJob = createServerFn({ method: 'POST' })
  .inputValidator((input: unknown) =>
    z.object({ jobId: z.string().uuid(), readToken: z.string().min(32).max(200) }).parse(input),
  )
  .handler(async ({ data }): Promise<AnalysisJobStatus> => {
    const { tokenMatches } = await import('./analysis-jobs.server');
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { data: job, error } = await supabaseAdmin
      .from('analysis_jobs')
      .select('status, result, error_message, read_token_hash')
      .eq('id', data.jobId)
      .maybeSingle();
    if (error) {
      console.error('[analysis-jobs] read failed', error.message);
      throw new Error('Could not check the analysis status. Try again.');
    }
    if (!job || !(await tokenMatches(data.readToken, job.read_token_hash))) return { status: 'missing' };
    if (job.status === 'completed') return { status: 'completed', result: job.result as JsonValue };
    if (job.status === 'failed') return { status: 'failed', error: job.error_message ?? 'The n8n workflow reported a failure.' };
    return { status: 'pending' };
  });
