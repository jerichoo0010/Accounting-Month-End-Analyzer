import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';

const createJobSchema = z.object({
  closeSessionId: z.string().min(1).max(200),
});

const getJobStatusSchema = z.object({
  jobId: z.string().uuid(),
  readToken: z.string().min(16).max(256),
});

export interface CreatedAnalysisJob {
  jobId: string;
  callbackToken: string;
  readToken: string;
}

export interface AnalysisJobStatusResponse {
  status: 'pending' | 'completed' | 'failed';
  resultJson: string | null;
  errorMessage: string | null;
  completedAt: string | null;
}

export const createAnalysisJob = createServerFn({ method: 'POST' })
  .inputValidator((input) => createJobSchema.parse(input))
  .handler(async ({ data }): Promise<CreatedAnalysisJob> => {
    const [{ generateSecretToken, sha256Hex }, { supabaseAdmin }] = await Promise.all([
      import('./analysis-jobs.server'),
      import('@/integrations/supabase/client.server'),
    ]);

    const callbackToken = generateSecretToken();
    const readToken = generateSecretToken();
    const [callbackTokenHash, readTokenHash] = await Promise.all([
      sha256Hex(callbackToken),
      sha256Hex(readToken),
    ]);

    const { data: row, error } = await supabaseAdmin
      .from('analysis_jobs')
      .insert({
        close_session_id: data.closeSessionId,
        callback_token_hash: callbackTokenHash,
        read_token_hash: readTokenHash,
        status: 'pending',
      })
      .select('id')
      .single();

    if (error || !row) {
      console.error('Failed to create analysis job:', error);
      throw new Error('Could not start background analysis job.');
    }

    return {
      jobId: row.id,
      callbackToken,
      readToken,
    };
  });

export const getAnalysisJobStatus = createServerFn({ method: 'POST' })
  .inputValidator((input) => getJobStatusSchema.parse(input))
  .handler(async ({ data }): Promise<AnalysisJobStatusResponse> => {
    const [{ sha256Hex, timingSafeEqualStr }, { supabaseAdmin }] = await Promise.all([
      import('./analysis-jobs.server'),
      import('@/integrations/supabase/client.server'),
    ]);

    const { data: row, error } = await supabaseAdmin
      .from('analysis_jobs')
      .select('status, result, error_message, completed_at, read_token_hash')
      .eq('id', data.jobId)
      .maybeSingle();

    if (error) {
      console.error('Failed to read analysis job:', error);
      throw new Error('Could not check analysis status.');
    }
    if (!row) {
      throw new Error('Analysis job not found.');
    }

    const providedHash = await sha256Hex(data.readToken);
    if (!timingSafeEqualStr(row.read_token_hash, providedHash)) {
      throw new Error('Analysis job not found.');
    }

    const status =
      row.status === 'completed' || row.status === 'failed' ? row.status : 'pending';

    return {
      status,
      resultJson: row.result != null ? JSON.stringify(row.result) : null,
      errorMessage: row.error_message ?? null,
      completedAt: row.completed_at ?? null,
    };
  });