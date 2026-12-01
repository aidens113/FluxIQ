# Environment Definition

Status: Active
Status detail: Phase 1 (defineEnvironment, environment-node identity, view, wiring, provider-free proof) merged 2026-12-01 (t1113); reconcile state across restarts next.
Created: 2026-11-30
Last updated: 2026-12-01
Owner: Senior supervisor agent
Scope: Core's side of one `defineEnvironment` for any environment: the environment-node contracts, the identity engine that scores client-declared attributes and mints the ids the model sees, the neutral view, and the compile step into Core's existing registrations.
Paired document: ../!FluxIQWebExtension/docs/working/environment-definition-plan.md (plan of record: the user's words, the frozen design, phases and acceptance)
Related: ./full-page-model-input-plan.md (current view, previews, batches)

## Current State

- **Plan of record is downstream.** The paired document holds the user's direction (2026-11-30, also in this repository's AGENTS.md), the frozen phase 1 design and the acceptance list; this document records Core-only findings.
- **Phase 1 is merged (t1113, 2026-12-01):** contracts (`@fluxiq/contracts/environment-nodes`, with the whole-token text screen), the identity engine (with `createElementMatcher` rebuilt on it), the neutral view, `defineEnvironment` / `registerEnvironment`, the environment client and test client, `server.retire_commands`, and a made-up environment proving the whole path with a scripted model. No web term enters the new areas. Two review fix rounds and the lead's decisions on them are recorded downstream.
- **Reconcile state across restarts is merged (t1119, 2026-12-01):** a store vouches for `not_seen` only for sessions it recorded; Core declares at session start what it may still ask about (`server.outstanding_commands`) and the client acknowledges what it forgot (`client.commands_forgotten`, sent in order behind queued results); a lasting act runs only once its record is kept; the command history keeps what may still come back, with no count limit. contracts 0.34.0, client-gateway-websocket 0.7.0, fluxiq 0.66.0. Detail and validation in the downstream ledger.

## Work Ledger

### 2026-12-01 - Phase 1 merged after two review fix rounds (t1113)
- Changed: `packages/contracts` (0.33.0), `packages/client-gateway-websocket` (0.6.0), `packages/fluxiq` (0.65.0) environment areas and the client gateway's reconcile; `docs/architecture/{environments.md,automation-studio/client-gateway.md}`; `docs/fluxnodes/examples/android-environment.md`.
- Validation: recorded in the downstream ledger entry of the same date.

### 2026-11-30 - Opened beside the downstream plan
- Changed: this document; AGENTS.md (the user's rules, in their words).
- Validation: not validated: plan only.
