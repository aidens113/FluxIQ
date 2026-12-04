# Settings

Status: Active
Status detail: Design done (t1128, downstream); E1, the registry and the resolver, is next. Who may set access settings waits on the user.
Created: 2026-12-02
Last updated: 2026-12-02
Owner: Senior supervisor agent
Scope: Core's side of one settings system: one registry of every setting, one resolver over seven layers (default, self-host file, panel workspace, panel project, client, FluxNode, run), the self-host file, overrides on both client paths, and each run's record of the values it used and where they came from.
Paired document: ../!FluxIQWebExtension/docs/working/settings-plan.md (plan of record: the user's words, findings, design, phases E1 to E10)
Related: ./fluxnode-only-plan.md

## Current State

- **Plan of record is downstream.** The user's rule (2026-11-30) is in both AGENTS.md files: "clients/individual fluxnodes should be able to override any config setting" and "people who self-host their panel should be able to change all config values via a file", "global values that is". The inventory of every setting and layer today, the design and the phases are in the paired document.
- **Decided by the lead (not the user's words):** no locks; `permissions.askAtStart` defaults to `"when-asked"`; the person's own values sit in the panel workspace layer; the file is `fluxiq.settings.json`, given by `fluxiq dev --settings` or `FLUXIQ_SETTINGS_FILE`, never searched for; Flow settings nothing reads are deleted in E5.
- **Decided (user, 2026-12-03, "For your waiting on you points, for points 1 and 2 do your recommended"):** access settings (sign-in, IAM, tenant isolation, which keys and servers exist, the dangerous-act question) are set only at Core's default, the file and the panel, as `SETTINGS_ACCESS_LAYERS` is built. Its doc comment still calls that a reading; the next paired task that touches contracts corrects it.
- **Next:** E1 in `packages/contracts` (a paired task), then E2 to E10 in the paired document's order.

## Work Ledger

### 2026-12-02 - Paired document created
- Owner: lead.
- Changed: this document.
- Why: the downstream design (t1128) names this document as its Core pair; E1 is about to start.
- Validation: `node scripts/structure-audit.mjs --rule working-docs --update` -> "baseline already current, not rewritten: 1325 entries across 16 rules"; `node scripts/structure-audit.mjs --rule working-docs` -> "passed (0 warning(s), 12 baselined)".
