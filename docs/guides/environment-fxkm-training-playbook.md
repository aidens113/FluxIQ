# Environment `.fxkm` Training Playbook (L1.5 + L2)

This playbook shows how to onboard a new `Environment` into FluxIQ's layered symbolic stack and produce a verified, deterministic L2 `.fxkm` pack in under one day with zero LLM calls.

## Stack Overview

1. **L1 Global Model** (`FLUXIQ_GLOBAL_MODEL_V0`): Domain-neutral taxonomy, field aliases, core lexicon, and stratified base rules.
2. **L1.5 Universal Affordance Calculus** (`lowerAffordanceTemplatesToEnvironment`): Maps your environment's concrete node attributes and actions onto 12 universal archetypes and 8 abstract affordances, compiling stratified K3-guarded fact, transition, and enter-and-submit method rules.
3. **L2 Environment Pack** (`trainEnvironmentL2Model`): Combines L1.5 lowered rules, optional static rules, and support-gated rules mined from offline `(beforeView, action, afterView)` traces, gates every rule through `filterRulesByObservabilityGate`, deduplicates deterministically, and seals a digest-verified `KnowledgePack` ready for `encodeKnowledgePackBinary`.

## One-Day Onboarding Checklist

### 1. Declare the `Environment` contract (1-2 hours)

Define attributes and actions using `defineEnvironment` from `@fluxiq/contracts/environment-nodes`:

- Set `showToModel: false` (or `exposeToReasoner: false`) on internal handles that the symbolic reasoner must never depend on.
- Never place secret attributes in rules; the observability gate blocks both `isSecretAttributeName` and `automationStudioSecretNamedKey` patterns.
- Mark irreversible actions with `lasting` (or `consequences: "declared"`). Both L1.5 lowering and trace mining fail closed to `safety: "lasting"`.
- Mark read-only queries with `returns: "data"` so lowered transitions default to `safety: "read_only"`.

### 2. Author `EnvironmentLoweringSpec` (1-2 hours)

Map your environment's concrete node attributes and actions to the 12 universal archetypes:

- `trigger`, `text_input`, `option_picker`, `toggle`, `disclosure`, `item_collection`, `item_row`, `modal_barrier`, `navigation_link`, `range_control`, `status_indicator`, `container_region`

And the 8 abstract affordances:

- `invoke`, `enter_value`, `select_option`, `flip_state`, `expand_collapse`, `inspect_collection`, `dismiss_barrier`, `navigate_target`

Only map attributes that are declared and exposed (`showToModel !== false` and `exposeToReasoner !== false`). Any rule touching a hidden, undeclared, or secret-pattern attribute or undeclared action is rejected by `filterRulesByObservabilityGate` and recorded in `observabilityReport`.

### 3. Record offline traces (2-3 hours)

Collect `EnvironmentTrainingEpisode[]` or `EnvironmentTrainingStep[]` from recordings, integration harnesses, or simulators. Each step holds `{ beforeView, action, targetRef?, params?, afterView, dataReturned?, outcome?, errorKind? }`.

- Transient faults (`outcome: "transport_error"` or `errorKind` in `timeout`, `lost_answer`, `view_unsettled`, `network_error`, `disconnected`) are skipped and counted in `stats.faultStepsSkipped`.
- Repeated positive observations matching `thresholds` (`minSupport`, `minDistinctContexts`, `minTransitionConfidence`, `minConceptSupport`) produce conflict-free transition rules and `linguistic_hypothesis` lexicon entries with zero LLM calls.

### 4. Train, verify, and emit `.fxkm` (1 hour)

```ts
import {
  encodeKnowledgePackBinary,
  FLUXIQ_GLOBAL_MODEL_V0,
  verifyKnowledgeBase
} from "fluxiq/connections"; // or runtime/connections barrels during development
import { trainEnvironmentL2Model } from "./training/index.ts";

const trained = trainEnvironmentL2Model(adapter);
const verification = verifyKnowledgeBase(
  [FLUXIQ_GLOBAL_MODEL_V0, trained.pack],
  adapter.environment
);
if (!verification.ok) {
  throw new Error(JSON.stringify(verification.issues, null, 2));
}
const binary = encodeKnowledgePackBinary(trained.pack);
```

Inspect `trained.observabilityReport` before shipping:

- Zero unexpected `hiddenAttributeCounts` or `undeclaredAttributeCounts` means your lowering spec matches the live `Environment` contract.
- Any `secretPatternAttributeCounts` hit flags a rule that must stay excluded.
- Confirm determinism by running `trainEnvironmentL2Model(adapter)` twice and comparing `trained.pack.digest`.

## Example A: Desktop File Manager

```ts
const fileManagerLowering = {
  globalDisabledAttribute: { attribute: "disabled", trueValue: true, falseValue: false },
  archetypes: {
    trigger: { matches: [{ attribute: "kind", values: ["button"] }] },
    text_input: { matches: [{ attribute: "kind", values: ["input"] }], valueAttribute: "value" },
    option_picker: { matches: [{ attribute: "kind", values: ["sort_picker"] }], valueAttribute: "value" },
    toggle: {
      matches: [{ attribute: "kind", values: ["switch"] }],
      activeState: { attribute: "selected", trueValue: true, falseValue: false }
    },
    disclosure: {
      matches: [{ attribute: "kind", values: ["folder_header"] }],
      activeState: { attribute: "expanded", trueValue: true, falseValue: false }
    },
    item_collection: { matches: [{ attribute: "kind", values: ["file_list"] }] },
    item_row: { matches: [{ attribute: "kind", values: ["file_row"] }] },
    modal_barrier: {
      matches: [{ attribute: "kind", values: ["modal_dialog"] }],
      activeState: { attribute: "open", trueValue: true, falseValue: false }
    },
    navigation_link: { matches: [{ attribute: "kind", values: ["sidebar_link"] }] },
    range_control: { matches: [{ attribute: "kind", values: ["zoom_slider"] }], valueAttribute: "value" },
    status_indicator: { matches: [{ attribute: "kind", values: ["status_badge"] }] },
    container_region: { matches: [{ attribute: "kind", values: ["pane"] }] }
  },
  affordances: {
    invoke: { action: "press", expectedContextField: "screen" },
    enter_value: { action: "type_text", submitAction: "press", expectedContextField: "screen" },
    select_option: { action: "choose" },
    flip_state: { action: "toggle_flag" },
    expand_collapse: { action: "press" },
    inspect_collection: { action: "read_list" },
    dismiss_barrier: { action: "dismiss", dismissTargetArchetype: "trigger" },
    navigate_target: { action: "press", expectedContextField: "directory" }
  }
};
```

Key properties derived automatically:

- Active `modal_dialog` raises `env_barrier_blocking($barrier)` and `env_view_obstructed("modal_barrier")`.
- Regular affordances require `env_view_obstructed("modal_barrier")` to be `unknown` (K3), while `dismiss_barrier` activates precisely when the barrier is blocking.
- Child `file_row` nodes link to parent `file_list` nodes via `env_collection_item($collection, $row)`.

## Example B: Terminal TUI

```ts
const terminalLowering = {
  globalDisabledAttribute: { attribute: "disabled", trueValue: true, falseValue: false },
  archetypes: {
    trigger: { matches: [{ attribute: "kind", values: ["menu_item"] }] },
    text_input: { matches: [{ attribute: "kind", values: ["command_prompt"] }], valueAttribute: "value" },
    option_picker: { matches: [{ attribute: "kind", values: ["list_picker"] }], valueAttribute: "value" },
    toggle: {
      matches: [{ attribute: "kind", values: ["flag_toggle"] }],
      activeState: { attribute: "enabled", trueValue: true, falseValue: false }
    },
    disclosure: {
      matches: [{ attribute: "kind", values: ["log_section"] }],
      activeState: { attribute: "expanded", trueValue: true, falseValue: false }
    },
    item_collection: { matches: [{ attribute: "kind", values: ["buffer"] }] },
    item_row: { matches: [{ attribute: "kind", values: ["buffer_line"] }] },
    modal_barrier: {
      matches: [{ attribute: "kind", values: ["prompt_overlay"] }],
      activeState: { attribute: "open", trueValue: true, falseValue: false }
    },
    navigation_link: { matches: [{ attribute: "kind", values: ["panel_link"] }] }
  },
  affordances: {
    invoke: { action: "send_key", expectedContextField: "screen" },
    enter_value: { action: "write_input", submitAction: "send_key", expectedContextField: "screen" },
    select_option: { action: "choose_option" },
    flip_state: { action: "send_key" },
    expand_collapse: { action: "send_key" },
    inspect_collection: { action: "read_buffer" },
    dismiss_barrier: { action: "send_escape", dismissTargetArchetype: "modal_barrier" },
    navigate_target: { action: "send_key", expectedContextField: "panel" }
  }
};
```

Notice `dismissTargetArchetype: "modal_barrier"`: when an environment dismisses an overlay by targeting the overlay itself (for example sending an escape action directly to `prompt_overlay`), the lowered rule omits the child-control requirement and targets the barrier node directly.

## Guardrails Reference

| Guardrail | Mechanism |
| --- | --- |
| Zero LLM dependency | Pure TypeScript over contracts, working memory, grounding, and knowledge-base utilities. |
| Hard observability projection | `filterRulesByObservabilityGate` rejects undeclared actions, undeclared attributes, `showToModel === false`, `!isAttributeExposedToReasoner`, and secret-pattern attributes. |
| Fail-closed safety | Any action that is undeclared, sets `lasting`, or sets `consequences` receives `safety: "lasting"`. |
| Acyclic K3 stratification | Strata 0 (`env_archetype`, `env_control_disabled`) -> 1 (`env_barrier_blocking`, `env_affordance`, `env_collection_item`, disclosure states) -> 2 (`env_view_obstructed`) -> 3 (`env_actionable_affordance`). |
| Conflict-free trace mining | One highest-support effect shape is emitted per `(action, discriminator)` signature, and `deduplicateRulesDeterministically` removes duplicate ids or alpha-normalized signatures. |
| Source files | `packages/fluxiq/src/runtime/connections/training/` (`observability-gate.ts`, `affordance-calculus.ts`, `universal-trainer.ts`, `index.ts`). |
