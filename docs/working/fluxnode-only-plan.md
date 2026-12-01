# FluxNode-Only

Status: Active
Status detail: Hard rule recorded 2026-11-30; phase A (audit and design) dispatched; implementation due the same day.
Created: 2026-11-30
Last updated: 2026-11-30
Owner: Senior supervisor agent
Scope: Core's side of making FluxNode runs the only way any client uses Core: the FluxNode service as the one caller of the build and run engine, the chat package as a FluxNode wrapper, runtime selection, and the structure rule that keeps it so.
Paired document: ../!FluxIQWebExtension/docs/working/fluxnode-only-plan.md (plan of record: the user's words, target, phases)
Related: ./environment-definition-plan.md

## Current State

- **Plan of record is downstream.** The hard rule is in this repository's AGENTS.md in the user's words; the target, phases and coordination with t1113 are in the paired document.
- **Phase A runs on paired task t1114:** an audit of the chat package, every engine entry besides the FluxNode service, and the offline-simulation path, then a design for the lead's approval.

## Work Ledger

### 2026-11-30 - Opened beside the downstream plan
- Changed: this document; AGENTS.md (the hard rule).
- Validation: not validated: plan only.
