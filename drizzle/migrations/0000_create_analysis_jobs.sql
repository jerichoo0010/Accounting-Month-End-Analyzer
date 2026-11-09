CREATE TABLE public.analysis_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  close_session_id TEXT NOT NULL,
  callback_token_hash TEXT NOT NULL,
  read_token_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
  result JSONB,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

GRANT ALL ON public.analysis_jobs TO service_role;

ALTER TABLE public.analysis_jobs ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.analysis_jobs IS 'Short-lived hand-off of n8n analysis results. Server-only: accessed through server code after verifying a per-job secret; no client policies by design.';