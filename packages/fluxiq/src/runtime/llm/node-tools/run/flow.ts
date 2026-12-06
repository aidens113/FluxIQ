// `core.run_flow`: the model's way to run part of the Flow again, and the loop
// binding that offers and answers it (t244).
//
// The user's rule (2026-10-02): the build and repair loops can run the Flow
// from a chosen step to test part of it; it never replaces the whole-Flow test.
// What it runs and where it stops is `./run-flow-part.ts`. This is the tool the
// model is shown, and when it is shown:
//
// - **Only where the loop drafts and runs its dry run.** A loop with no draft
//   has no Flow to run, and a loop whose caller turned the dry run off cannot
//   run a step again (`../loop-configuration.ts`, `dryRun`).
// - **From the first decision, and never withdrawn** (page-diff D11: one fixed
//   tool list for the whole run, so the head of every request stays the same).
//   While the draft holds no proposed step that can run again -- one with what
//   it ran with and how to run it again, as before the first step and in a
//   draft carried whole from an earlier Flow -- a call is refused by name
//   (`run_flow.nothing_to_run`), with a short answer that says why.
// - **Only where the caller's own tools can act.** A loop offered nothing that
//   changes anything -- a repair's exploration -- is one where nothing can
//   mutate, and the loop's repeat rules and its configuration check both read
//   that from the tools it offers (`../repeat-policy.ts`). Core's tool must not
//   quietly turn such a loop into one that can.
// - **Never in place of a tool the loop was given under the same id.**
//
// It is Core's: the Flow's steps are Core's draft, whatever domain runs them,
// so its words name the target, never a page.

import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AuthoringPartOfStep } from "../../../flow-authoring/bootstrap/record-defaults/index.ts";
import { automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../flow-authoring/draft/index.ts";
import type { AutomationStudioLlmEvidenceTool, AutomationStudioLlmEvidenceToolExecutionResult } from "../../evidence-loop.ts";
import { runAutomationStudioFlowDraftPart } from "./flow-part.ts";
import type { AutomationStudioFlowDraftReplayDefinitionOf, AutomationStudioFlowDraftReplayForward, AutomationStudioFlowDraftReplayNodeOf } from "../replay/index.ts";
// The id lives in its own module, which a reader of this tool's answers imports without this one (t973).
import { AUTOMATION_STUDIO_LLM_RUN_FLOW_TOOL_ID } from "./run-flow-tool-id.ts";

/** The most tools a loop may offer (`../evidence-loop-decision.ts`); the tool is not added past it. */
const MAX_TOOLS = 32;

/** The code a call is refused under while the Flow has no step that can run again, and what it is told. */
const NOTHING_TO_RUN_CODE = "run_flow.nothing_to_run";
const NOTHING_TO_RUN = "Nothing was run: no step of the Flow can be run again yet. Run the steps the Flow needs first; a step that works joins it.";

const DESCRIPTION = [
  "Run the Flow's own steps again, from step `from` to step `to` (or to its last step), numbered as the draft shows them,",
  "on the target as it stands now: nothing is reset first.",
  "Each step runs with exactly the arguments the Flow runs it with, and no model is attached; a step whose effect lasts is checked, not repeated.",
  "A step the Flow does not always run may not pass without stopping the run; any other step that does not pass stops it there, and the target is left where it stopped.",
  "Use it to test a part you repaired without running everything.",
  "It is never the Flow's test: the Flow is finished only once it has run whole from its start and been judged, and any change after that needs another whole run."
].join(" ");

/**
 * The same tool as the forward run (t861, plan D2): what you wrote, run on the rows not yet done. It is the work,
 * not a test, so it never says the Flow must be finished or judged.
 */
const FORWARD_DESCRIPTION = [
  "Run what you wrote forward, from step `from` to step `to` (or to its last step), numbered as the draft shows them, from where the view is now:",
  "nothing is reset and it never starts from the top.",
  "A repeat in the range runs whole: its list is read again, on the list's own view if it was before the range, and each of its steps runs on the rows not done yet, with exactly the arguments the Flow runs it with.",
  "A row already done is left out and nothing is sent for it; a step whose effect lasts really acts on a row not done yet.",
  "Do the first row by hand first, so a wrong loop shows after one row.",
  "A step that does not pass on a row ends that row's pass: nothing lasting is sent for it after that, the row is named in the answer, and the run goes on with the next row, from the list.",
  "A step outside a repeat that does not pass stops the run there and the view is left where it stopped; the answer counts the rows done, skipped and failed, and shows the view as it then stands."
].join(" ");

/** `core.run_flow` as the loop offers it: a fresh copy each time, so no loop can change what the next one offers. `forward` is the forward run's wording. */
export function automationStudioLlmRunFlowTool(forward = false): AutomationStudioLlmEvidenceTool {
  return {
    toolId: AUTOMATION_STUDIO_LLM_RUN_FLOW_TOOL_ID,
    description: forward ? FORWARD_DESCRIPTION : DESCRIPTION,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["from"],
      properties: {
        from: { type: "integer", minimum: 1, description: "The number of the first step to run, as the draft shows it." },
        to: { type: "integer", minimum: 1, description: "The number of the last step to run; the Flow's last step when absent." }
      }
    },
    effect: "mutate"
  };
}

type RunFlowLoop = {
  tools: AutomationStudioLlmEvidenceTool[];
  executeTool(input: { callId: string; toolId: string; value: JsonObject; signal?: AbortSignal }): Promise<JsonValue | AutomationStudioLlmEvidenceToolExecutionResult>;
  /** The loop's own draft, read at each call: the steps it runs are the draft as it stands then. */
  steps: readonly AutomationStudioFlowDraftStep[];
  /** Whether the loop drafts and runs its dry run. */
  enabled: boolean;
  /** The build's lasting acts, read when a part run first needs them, as the dry run reads them (`./dry-run-gate.ts`). */
  lastingActs?: (() => Promise<ReadonlySet<string>>) | undefined;
  /** The node each step names, so a repeat whose list is in the range runs once per row (`./run-flow-part.ts`). */
  nodeOf?: AutomationStudioFlowDraftReplayNodeOf | undefined;
  /** Each step's full node definition, so a read in the range sends its assembled record output (`./run-flow-part.ts`). */
  definitionOf?: AutomationStudioFlowDraftReplayDefinitionOf | undefined;
  /** The scoped task part, shared with the whole dry run's record defaults. */
  partOf?: AuthoringPartOfStep | undefined;
  /** The columns the instruction names, so a read in the range declares the saved Flow's columns (`./flow-part.ts`). */
  namedColumns?: readonly string[] | undefined;
  /** The forward run (`../replay/forward.ts`): `core.run_flow` is then offered with the dry run off, and runs forward. */
  forward?: AutomationStudioFlowDraftReplayForward | undefined;
  /** Which keys of a result are a view of the page, so a forward run's answer can show the page it left (`./flow-part.ts`). */
  observedStateKeys?: readonly string[] | undefined;
};

/**
 * The loop's tools with `core.run_flow` after them, when it may be offered;
 * an executor that answers it by running the draft's steps through the loop's
 * own executor and passes every other call on; and whether a tool may be
 * offered to the next decision, which `core.run_flow` always is.
 */
export function automationStudioLlmRunFlowBinding(loop: RunFlowLoop): {
  tools: AutomationStudioLlmEvidenceTool[];
  executeTool: RunFlowLoop["executeTool"];
  offered(tool: AutomationStudioLlmEvidenceTool): boolean;
} {
  const { tools, steps } = loop;
  const adds = loop.enabled && Array.isArray(tools) && tools.length > 0 && tools.length < MAX_TOOLS
    && tools.some((tool) => tool.effect === "mutate" || tool.perCallEffect === true)
    && !tools.some((tool) => tool.toolId === AUTOMATION_STUDIO_LLM_RUN_FLOW_TOOL_ID);
  const executeTool = loop.executeTool;
  // The loop's own free look, which a forward run takes again when it ends (`./flow-part.ts`).
  const opening = Array.isArray(tools)
    ? tools.find((tool) => tool.effect === "observe" && tool.initialObservation !== undefined)
      ?? tools.find((tool) => tool.initialObservation !== undefined && (tool.toolId !== "core.run_node" || typeof tool.initialObservation.input.node === "string"))
    : undefined;
  const look = loop.forward && opening?.initialObservation && loop.observedStateKeys?.length ? { toolId: opening.toolId, input: opening.initialObservation.input, observedStateKeys: loop.observedStateKeys } : undefined;
  return {
    tools: adds ? [...tools, automationStudioLlmRunFlowTool(loop.forward !== undefined)] : tools,
    executeTool: adds
      ? async (input) => input.toolId === AUTOMATION_STUDIO_LLM_RUN_FLOW_TOOL_ID
        ? !replayable(steps) ? nothingToRun() : runAutomationStudioFlowDraftPart({ steps, value: input.value, callId: input.callId, executeTool, signal: input.signal, ...(loop.lastingActs ? { lastingActs: await loop.lastingActs() } : {}), ...(loop.nodeOf ? { nodeOf: loop.nodeOf } : {}), ...(loop.definitionOf ? { definitionOf: loop.definitionOf } : {}), ...(loop.partOf ? { partOf: loop.partOf } : {}), ...(loop.namedColumns ? { namedColumns: loop.namedColumns } : {}), ...(loop.forward ? { forward: loop.forward } : {}), ...(look ? { look } : {}) })
        : executeTool(input)
      : executeTool,
    // Offered from the first decision; a call before there is anything to run is refused by name (header).
    offered: () => true
  };
}

/** Whether the draft holds a proposed step that can run again: what it ran with, and how to run it again. */
function replayable(steps: readonly AutomationStudioFlowDraftStep[]): boolean {
  return steps.some((step) => automationStudioFlowDraftStepIsProposed(step) && step.ranWith !== undefined && step.replay !== undefined);
}

/** The refusal of a call made before the Flow has a step that can run again: by name, short, and nothing ran. */
function nothingToRun(): AutomationStudioLlmEvidenceToolExecutionResult {
  return { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: NOTHING_TO_RUN_CODE, reason: NOTHING_TO_RUN }, effectApplied: false, resultCode: NOTHING_TO_RUN_CODE };
}
