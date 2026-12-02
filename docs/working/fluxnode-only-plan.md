# FluxNode-Only

Status: Active
Status detail: Phases A, B and C (provider-free) merged 2026-12-01 (t1114); follow-ups (t1125), docs (phase D) and the settings system (phase E) next.
Created: 2026-11-30
Last updated: 2026-12-01
Owner: Senior supervisor agent
Scope: Core's side of making FluxNode runs the only way any client uses Core: the FluxNode service as the one caller of the build and run engine, the chat package as a FluxNode wrapper, runtime selection, and the structure rule that keeps it so.
Paired document: ../!FluxIQWebExtension/docs/working/fluxnode-only-plan.md (plan of record: the user's words, target, phases)
Related: ./environment-definition-plan.md

## Current State

- **Plan of record is downstream.** The hard rule is in this repository's AGENTS.md in the user's words; the target, phases, decisions and the measured model calls are in the paired document.
- **Merged (t1114, 2026-12-01):**
  - **One engine entry:** the FluxNode service is the only caller of the build and run engine, held by the `engine-entry` structure rule, and the public service type has no engine method.
  - **Removed:** the old endpoints, candidate, project and legacy modes, and runtime-session starters.
  - **The chat:** a FluxNode wrapper in `@fluxiq/ui-components`, reaching Core only through `@fluxiq/sdk`.
  - **Environments:** the environment scope is checked at every FluxNode start; runtime bundles and conversation environments are bound in `runtime.ts`.
  - **Recordings and the offline engine:** recordings are kept per Flow, and the offline engine is on by default for every environment.
  - Versions: contracts 0.35.0, fluxiq 0.67.0, sdk 0.5.0, ui-components 0.19.0, client-gateway-websocket 0.8.0.
- **Next (t1125):** the run result's failed status, explore-mode drafts paying twice, the web engine and toggled controls, recording the starting screen in Core, replay making an accepted offer optional, and build lifecycle hooks (after t1124).

## Work Ledger

### 2026-12-01 - FluxNode runs are the only way into the engine (t1114)
- Changed: see the downstream ledger entry of the same date.
- Validation: recorded in the downstream ledger entry of the same date (Core suites, check and audit re-run by the lead).

### 2026-11-30 - Opened beside the downstream plan
- Changed: this document; AGENTS.md (the hard rule).
- Validation: not validated: plan only.
