<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

- Repair and deduplicate flagged-item statuses at the IndexedDB boundary, without renormalizing financial data; all screens must read the same persisted status.
- Retain explicit accountant status provenance and full edit history across status repairs and webhook retries, so imported data cannot overwrite user decisions.
- Open Item transitions use authenticated server verification and an IndexedDB compare-and-commit; immutable per-item history archives responses, and explicit dependency IDs govern prerequisite checks without financial mutations.
- Blocking resolution uses a server-owned n8n verification URL and fails closed unless the service confirms issueAddressed, item/session identity, evidence, and all validatedDependencyIds; browser snapshots are not authoritative source evidence.
- Revalidate the persisted blockers and the candidate entry balance on every approval path; resolving an item alone never approves an entry.
- Keep session and navigation context objects stable across hot module reloads so retained providers and refreshed consumers cannot become disconnected.
- Generate financial drafts with a read-only scenario engine separate from ingestion and entry approval, so hypothetical postings never alter persisted decisions; use explicit money units with version-2 cents compatibility and integer minor-unit arithmetic for dollar-valued inputs.
- Financial report projections prefer preserved source debit/credit balances over legacy mapped values; require complete labeled comparisons and prior-month activity for YTD, and keep report-only maturity/earnings validation separate from persisted records.
- Resolve report accounts by source accountId with legacy ID aliases, without rewriting persisted accounts; reject unmatched source mappings and all-zero inputs before claiming reconciliation.
- Include lazy CommonJS export dependencies in Vite optimizeDeps before serving the preview, so late optimization cannot mix retained React renderers and refreshed hooks from different module generations.
- Statement classification rules live in src/lib/account-classification.ts (subgroup metadata first, then name rules; loans need maturity metadata) so grouping stays configurable and per-session.
- Report-only accountant configuration overrides source presentation rules and is atomically audited in IndexedDB; company mappings carry forward without mutating accounting records.
- Deterministic reconciliation consumes explicitly unit-labeled original sourceChecks, never AI arithmetic; unavailable source contracts fail verification and preserve raw findings.
- Analysis uploads reach n8n only through the analyze relay server function, which forwards solely to public HTTPS n8n /webhook/ paths; browsers cannot read n8n error replies cross-site, and the URL check keeps the relay from reaching arbitrary hosts.
