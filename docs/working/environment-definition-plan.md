# Environment Definition

Status: Active
Status detail: Phase 1 (t1113), reconcile across restarts (t1119), Phase 2 Unit 1 (t1134), and Phase 2 Unit 2 (t1156 — full web cutover onto `defineEnvironment`/`registerEnvironment`, merged 2026-12-06 at `cc5a79757`, `fluxiq@0.89.0`) are complete and verified; Phases 3–4 (remaining Core `Element*`/`runtime` renames and web-word cleanup) remain.
Created: 2026-11-30
Last updated: 2026-12-06
Owner: Senior supervisor agent
Scope: Core's side of one `defineEnvironment` for any environment: the environment-node contracts, the identity engine that scores client-declared attributes and mints the ids the model sees, the neutral view, and the compile step into Core's existing registrations.
Paired document: ../!FluxIQWebExtension/docs/working/environment-definition-plan.md (plan of record: the user's words, the frozen design, phases and acceptance)
Related: ./full-page-model-input-plan.md (current view, previews, batches)

## Current State

- **Plan of record is downstream.** The paired document holds the user's direction (2026-11-30, also in this repository's AGENTS.md), the frozen phase 1 design and the acceptance list; this document records Core-only findings.
- **Phase 1 is merged (t1113, 2026-12-01):** contracts (`@fluxiq/contracts/environment-nodes`, with the whole-token text screen), the identity engine (with `createElementMatcher` rebuilt on it), the neutral view, `defineEnvironment` / `registerEnvironment`, the environment client and test client, `server.retire_commands`, and a made-up environment proving the whole path with a scripted model. No web term enters the new areas. Two review fix rounds and the lead's decisions on them are recorded downstream.
- **Reconcile state across restarts is merged (t1119, 2026-12-01):** a store vouches for `not_seen` only for sessions it recorded; Core declares at session start what it may still ask about (`server.outstanding_commands`) and the client acknowledges what it forgot (`client.commands_forgotten`, sent in order behind queued results); a lasting act runs only once its record is kept; the command history keeps what may still come back, with no count limit. contracts 0.34.0, client-gateway-websocket 0.7.0, fluxiq 0.66.0. Detail and validation in the downstream ledger.

## Work Ledger

### 2026-12-06 - Phase 2 Unit 2 merged (t1156, web cutover onto `defineEnvironment`)
- Changed: `packages/fluxiq` (`0.89.0`, Core merge `cc5a79757`): `framework/environments/{evidence,register,targets}` hooks (`environmentArrivalNode`, `core-look` witness on `core.run_node`, `fluxNodeEnvironments.viewOf`, saved-target contradiction gate), deleted legacy `runtime/llm/view-channel` (`core.full_page`/`pageChannel`), added `r2-f` undeclared-outputs act-only completion (`service/answer-first/` + updated `act-only.test.ts`).
- Validation: `typecheck-changed` -> `49 file(s) in 1 project(s), 0 error(s)`; `vitest-groups --groups=parallel,real-sql` -> `parallel` 6 files `49/49` (`no-web-words.test.ts` `2/2`), `real-sql` 4 files `12/12` (`act-only.test.ts` `7/7`, `undeclared-action-only` `6/6`); `node scripts/structure-audit.mjs` -> `passed (475 warning(s), 1134 baselined)`; all 5 Core libraries built and cached.

### 2026-12-01 - Phase 1 merged after two review fix rounds (t1113)
- Changed: `packages/contracts` (0.33.0), `packages/client-gateway-websocket` (0.6.0), `packages/fluxiq` (0.65.0) environment areas and the client gateway's reconcile; `docs/architecture/{environments.md,automation-studio/client-gateway.md}`; `docs/fluxnodes/examples/android-environment.md`.
- Validation: recorded in the downstream ledger entry of the same date.

### 2026-11-30 - Opened beside the downstream plan
- Changed: this document; AGENTS.md (the user's rules, in their words).
- Validation: not validated: plan only.
