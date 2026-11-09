# Open Items status correction
- [x] Complete final report fixes: deterministic original-source diagnostics, saved company classifications, audited basis confirmation, compatible comparisons, full closing dates and isolated numbered PDF/Excel output; scenario amounts and records preserved in tests and browser checks.
- [ ] Verify report-policy confirmation through a signed-in Lovable visit; sandbox has no Lovable identity, so the interface correctly refuses unauthenticated confirmation. Confirm original bank/invoice extraction in real sessions; unrecognized or absent source fields deliberately show Unable to verify rather than guessing.
- [x] Strengthen resolution response/history, authenticated server verification and dynamic dependencies without changing layout or figures; 107 tests pass and browser confirms fresh responses/history and unauthenticated refusal.
- [ ] Verify successful blocker resolution end-to-end: requires a signed-in Lovable browser and n8n verification response confirming verified/issueAddressed, session/item IDs, evidence and validatedDependencyIds; existing follow-up output alone deliberately cannot resolve blockers.
- [x] Validate nine specified September balances against the actual persisted preview and fix source accountId matching across draft scenarios without record changes; real session verifies $7,252.50 proposed, $0 approved, $0 reconciliation difference, with browser regression coverage.
- [x] Fix debit/credit trial-balance projection and validate nonzero balances without rewriting records; verified with preserved-source fixture, actual user-browser data remains inaccessible.
- [x] Redesign formal monthly/YTD income and balance-sheet reports with reliable comparisons and review notes below.
- [x] Add and verify draft PDF/Excel exports, calculation safeguards, and desktop/mobile report alignment; corrected comparative equity subtotals during visual QA, PDF page has no clipping or overlap.
- [x] Implement three local draft statement scenarios with monetary-unit compatibility and explicit account validation.
- [x] Display income statement, balance sheet, adjustment impact, review warnings, and reconciliation without changing stored records.
- [x] Test scenario rules and verify the stored September fixture end-to-end; original user-browser data is not accessible in the sandbox, so actual account balances remain unverified.
- [x] Verify and correct the navigation-context blank screen during partial preview reloads; module reload test and browser navigation passed without errors.
- [x] Trace ingestion, persistence, counters, badges, and approval guards.
- [x] Correct explicit mapping and repair imported statuses while preserving audited decisions and entry data.
- [x] Verify nine unresolved items, two active payroll blockers, deduplication, and resolution persistence with tests and a browser-imported fixture; original user-browser session is inaccessible here and repairs automatically when loaded there.- [x] Improve income statement/balance sheet: configurable grouping, YTD-basis tracking, Net Fixed Assets, Total Liabilities, three-way categorized deduped warnings; tested with fixtures.

- [ ] Long-running n8n analysis: n8n replies right away, then posts results back to the app; the app waits for them
