# Environment Definition

Status: Active
Status detail: Phase 1 (defineEnvironment, environment-node identity, view, wiring, provider-free proof) dispatched 2026-11-30.
Created: 2026-11-30
Last updated: 2026-11-30
Owner: Senior supervisor agent
Scope: Core's side of one `defineEnvironment` for any environment: the environment-node contracts, the identity engine that scores client-declared attributes and mints the ids the model sees, the neutral view, and the compile step into Core's existing registrations.
Paired document: ../!FluxIQWebExtension/docs/working/environment-definition-plan.md (plan of record: the user's words, the frozen design, phases and acceptance)
Related: ./full-page-model-input-plan.md (current view, previews, batches)

## Current State

- **Plan of record is downstream.** The paired document holds the user's direction (2026-11-30, also in this repository's AGENTS.md), the frozen phase 1 design and the acceptance list; this document records Core-only findings.
- **Phase 1 runs on a paired task branch:** contracts, the identity engine (with `createElementMatcher` rebuilt on it), the neutral view, `defineEnvironment` / `registerEnvironment`, and a made-up environment proving the whole path with a scripted model. No web term enters the new areas.

## Work Ledger

### 2026-11-30 - Opened beside the downstream plan
- Changed: this document; AGENTS.md (the user's rules, in their words).
- Validation: not validated: plan only.
