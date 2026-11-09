/** Browser-safe rules for relaying the analysis upload to n8n through the app's server. */

export const MIN_RELAY_TIMEOUT_MS = 10000;
export const MAX_RELAY_TIMEOUT_MS = 900000;

export type AnalyzeRelayResult =
  | { ok: true; status: number; body: string; elapsedMs: number; job: { id: string; readToken: string } | null }
  | { ok: false; kind: 'config' | 'timeout' | 'network'; message: string; elapsedMs: number }
  | { ok: false; kind: 'http'; status: number; body: string; elapsedMs: number };

export function clampRelayTimeout(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return MAX_RELAY_TIMEOUT_MS;
  return Math.min(MAX_RELAY_TIMEOUT_MS, Math.max(MIN_RELAY_TIMEOUT_MS, Math.round(n)));
}

const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i;
const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[.*\])$/;

/** Only public HTTPS n8n webhook paths may be relayed; anything else is refused before any request. */
export function webhookUrlError(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return 'The Analyze Packet Webhook URL in Settings is not a valid web address.';
  }
  if (url.protocol !== 'https:') return 'The Analyze Packet Webhook URL must start with https://.';
  if (url.username || url.password) return 'The Analyze Packet Webhook URL must not contain a username or password.';
  if (PRIVATE_HOST.test(url.hostname) || IP_LITERAL.test(url.hostname)) {
    return 'The Analyze Packet Webhook URL must use a public n8n domain name, not a local or numeric address.';
  }
  if (!/^\/webhook(-test)?\//.test(url.pathname)) {
    return 'The Analyze Packet Webhook URL must be an n8n webhook address (its path starts with /webhook/ or /webhook-test/).';
  }
  if (url.hostname.includes('YOUR-N8N-DOMAIN')) return 'The Analyze Packet Webhook URL is still the placeholder. Update it in Settings.';
  return null;
}

function seconds(ms: number): string {
  return `${Math.round(ms / 1000)} seconds`;
}

/** Turn a failed relay into a message that names n8n's real reply. */
export function relayFailureMessage(result: Exclude<AnalyzeRelayResult, { ok: true }>): string {
  if (result.kind === 'config') return result.message;
  if (result.kind === 'timeout') {
    return `n8n did not reply within ${seconds(result.elapsedMs)}. Check that the workflow reaches its Respond to Webhook node, or raise the Request Timeout in Settings.`;
  }
  if (result.kind !== 'http') return `The app could not reach n8n: ${result.message}`;
  const snippet = result.body.trim().slice(0, 300);
  const detail = snippet ? ` n8n said: ${snippet}` : '';
  switch (result.status) {
    case 524:
    case 504:
      return `n8n's hosting closed the connection after ${seconds(result.elapsedMs)} because the workflow had not replied yet (status ${result.status}). The workflow may still finish in n8n, but this run cannot receive its result. Make the workflow faster or reply first and send results later.`;
    case 404:
      return `n8n does not recognise this webhook (status 404). Check the URL in Settings and that the workflow is published/active.${detail}`;
    case 401:
    case 403:
      return `n8n refused the request (status ${result.status}). Check the webhook's authentication setting in n8n.${detail}`;
    case 413:
      return 'The uploaded files are too large for n8n to accept (status 413). Try smaller files.';
    default:
      return result.status >= 500
        ? `The n8n workflow failed while running (status ${result.status}). Open the execution in n8n to see which node errored.${detail}`
        : `n8n returned status ${result.status}.${detail}`;
  }
}
