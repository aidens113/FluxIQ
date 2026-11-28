# Current Model View Delivery

Status: Active
Status detail: Current views and ordered batches integrated; t1107 human model messages are under final verification.
Created: 2026-11-28
Last updated: 2026-11-28
Owner: Senior supervisor agent
Scope: Domain-neutral current observation delivery and ordered action batches; browser rendering, identity and expansion are downstream.
Paired document: ../!FluxIQWebExtension/docs/working/full-page-model-input-plan.md
Related: downstream implementation brief `docs/working/full-page-model-input-plan/briefs/t1103-current-view.md` in the paired checkout.

## Current State

- t1108 phase5 unitA is assigned for reusable pure processing kernels and generic JSON/regex operators. Existing service pipeline behavior remains compatible; engine/components must not import framework services. The worker proposes neutral exports/schema before code edits. Canonical graph execution, admission, model tools, persistence and source integration remain separate dependent units. Paired downstream brief/report own coordination.

- t1107 phase 6 passed lead verification: 357 Core tests, 66 shared UI tests and both package typechecks with current cache stamps. Existing summary carries screened human narration across decisions, batches, repairs and both judges; structured outcomes remain authoritative. Six punctuation baseline entries were removed by the owning script. Paired integration is next; live visual acceptance remains pending. Concurrent t1106 complete-source work remains separate.

- User authorized execution with workers. t1103 is paired with the downstream branch.
- Worker implementation_map owns phases 2 and 3 under the downstream written brief.
- Reuse observedStateKeys and core.current_view for the latest whole domain-supplied view.
- Historical results retain immutable references; old page copies do not accumulate.
- Deprecated pageChannel declarations contribute their member to generic observed-state keys only.
- No new URL, DOM, handle or list interpretation belongs in Core.
- Browser capture, rendering, list expansion and identity stay downstream.
- Existing internal capture and saved Flow replay remain executable; look tools leave model admission.
- Batch actions, hierarchy datasets and human messages follow as separate units.
- Lead independently verified 68 owning Core tests and 227 downstream tests, both package typechecks, both structure audits and mirror/model-text checks. Fluxiq 0.57.0 carries the additive continuation hook and compatible current-view delivery.
- Live browser acceptance and complete-data capture wiring remain separate pending phases.
- Current-view delivery is now integrated. t1104 adds ordered batches using existing execution/settlement with backend admission, trusted continuation and isolated preflight capability; lead independently passed 90 owning tests and 78 prior-call replay tests, current package typecheck and both audits. No live acceptance claimed.

## Validation

Run touched-owner tests, package typechecks and the structure audit. No extra full sweep.
Verify exact request projection and stale-reference behavior before paired integration.
Real browser acceptance is downstream and must be reported separately from unit checks.

## Work Ledger

### 2026-11-28 - Merge prompt gate corrected deliberately
- Validation: Core task finish's 70-test contract gate -> 39 passed, 31 failed because the separate pinned prompt file and ordering expectations still described the old summary instruction. Core was not merged by that failed attempt.
- Changed: regenerated the 12 prompt pins through `FLUXIQ_UPDATE_SYSTEM_PROMPT_PINS=1` and their owning test; updated exact domain/prose ordering assertions for the common message instruction and retained compact-output bound. A full-string comparison against the prior dev pins proved the only changes are that common instruction and the intended compact-output wording replacement.
- Validation: `pnpm.cmd --dir packages/fluxiq exec vitest run src/runtime/llm/deepseek/tests/system-prompt.test.ts` with the explicit regeneration flag -> 45 passed. Task finish will rerun the complete contract gate.

### 2026-11-28 - Human model messages independently verified
- Validation: the exact 27-file `pnpm.cmd --filter fluxiq exec vitest run` matrix in downstream reports/t1107-human-messages.md -> 357 passed (lead, 53.80s).
- Validation: `pnpm.cmd --filter @fluxiq/ui-components exec vitest run src/chat/view/tests/step-message-view.test.ts src/chat/view/tests/action-card-view.test.ts src/chat/stream/step/tests/card-words.test.ts src/chat/stream/step/tests/messages.test.ts` -> 66 passed in 4 files (lead, 10.87s).
- Validation: `pnpm.cmd --filter fluxiq check` and `pnpm.cmd --filter @fluxiq/ui-components check` -> exit 0, inputs and outputs match their current stamps. Lead full audit initially found a stale working-document index after header edits; regeneration and rerun passed with 587 warnings and 1747 baseline entries. Downstream audit passed with 266 warnings and 580 baseline entries.
- Changed: current architecture documents message ownership and status precedence. Versions: fluxiq 0.59.0, ui-components 0.18.0. No live model, browser, panel management or full suite was run.

### 2026-11-28 - Human-message punctuation guard independently ratcheted
- Validation: `node scripts/structure-audit.mjs --rule human-wording-em-dash --json` -> no failures, warnings or suppressed findings (lead).
- Changed: `node scripts/structure-audit.mjs --rule human-wording-em-dash --update` -> removed all six existing fingerprints covering eight generated literal occurrences. Lead inspected the exact diff: no other rule changed; 1747 baseline entries remain.
- Follow-up: independent response, judge and shared UI checks. No visual or live model acceptance inferred from the static rule.

### 2026-11-28 - Ordered actions verified
- Changed: action_batch grammar/coordinator, existing action/permission/loop gates, trusted host-scope constructor forwarding, provider preflight isolation and explicit partial receipts. Fluxiq 0.58.0 is the additive feature version.
- Validation: lead exact owning matrix in downstream `reports/t1104-action-batches.md` -> 90 passed / 11 files; prior-node owner -> 78 passed / 5 files. `pnpm.cmd --filter fluxiq check` -> exit 0 with current stamp; `node scripts/structure-audit.mjs` -> passed, 587 warnings / 1753 baselined.
- Validation: `pnpm.cmd exec vitest run src/runtime/llm/repeat-guard/loop-detection/tests/ladder.test.ts --maxWorkers 3 --minWorkers 1` -> 35 passed; 203 lead-verified tests total.
- Follow-up: paired integration, then t1106 verified source receipts and complete-data processing. No full sweep or live run.

### 2026-11-28 - Current-view unit independently verified
- Changed: latest whole observation delivery, deprecated channel compatibility, neutral action-continuation hook; downstream owns lean rendering and bounded retained ranges. No DOM interpretation added to Core.
- Validation: owning `pnpm.cmd exec vitest run` matrix in downstream report `t1103-current-view.md` -> lead observed 68 passed in 7 files. `pnpm.cmd --filter fluxiq check` -> exit 0, cache-stamped; `node scripts/structure-audit.mjs` -> passed, 587 warnings / 1753 baselined.
- Validation: downstream owning matrix -> 227 passed; source/test typechecks -> exit 0; structure audit -> passed; mirror -> 88 files match; model-text -> ok.
- Limits: estimates are labelled, not actual tokenizer counts. No live browser, paid run, full sweep or dataset-cap-removal acceptance claimed.

### 2026-11-28 - Paired implementation started
- Changed: task brief and paired working document.
- Validation: not validated; implementation in progress.
- Follow-up: worker report, independent checks, paired integration.
