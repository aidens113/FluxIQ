// Running a Flow, seeing what a run did, and the trust a paired browser holds.
//
// The inspections are here rather than in a reading of their own because
// "why did it fail" is asked in the same breath as "run it", and a person
// switching between the two should not be switching vocabularies.

import { RUNTIME_ACTION_PAGE_SIZE, RUNTIME_RUN_PAGE_SIZE, exportRuntimeRunAudit, getRuntimeRunDetail, handBackRuntimeRun, listRuntimeRunActions, listRuntimeRuns, readRuntimeRun, startRuntimeRun, stopRuntimeRun, takeOverRuntimeRun } from "../../../runtime";
import { runEndingLine } from "../../../fluxnode-runs";
import { automationStudioViewId } from "../../../views";
import { definePanelCapability, panelCapabilityResult, type PanelCapability, type PanelCapabilityOutcome } from "../contract";
import { PROJECT, FLOW, RUN } from "./argument";
import { str } from "./value";

// Running a Flow is running its FluxNode (`../../../fluxnode-runs`): the SDK client with the panel session, and
// Stop, Take control and Return control are the run's own. None of these calls a runtime-session endpoint.
export const RUNNING_CAPABILITIES: readonly PanelCapability[] = [
  definePanelCapability({
    id: "run.execute",
    title: "Run a Flow",
    summary: "Starts the Flow's FluxNode for real and says which run it is; it replays what the Flow has learned and repairs it where the page changed. Ask how it is going to hear how it ended.",
    group: "Running",
    phrases: ["run it", "run the flow", "go", "start it", "execute the flow", "try it"],
    control: { view: automationStudioViewId.runtime, label: "Run" },
    endpoints: [],
    fluxNode: true,
    arguments: [PROJECT, FLOW, { name: "inputs", kind: "json", describe: "The values the Flow asks for, by name, if it asks for any.", required: false }],
    consequences: ["create_new"],
    invoke: async (context, args) => {
      const inputs = args.inputs && typeof args.inputs === "object" && !Array.isArray(args.inputs) ? args.inputs as Record<string, unknown> : undefined;
      const started = await startRuntimeRun({ projectId: str(args, "projectId"), flowId: str(args, "flowId"), ...(inputs ? { inputs } : {}) });
      return started.ok
        ? { status: "done", summary: `The Flow is running (run ${started.run.runId}).`, payload: started.run }
        : { status: "failed", summary: `The Flow could not be run: ${started.error}`, error: started.error, ...(started.retryable ? { retryable: true as const } : {}) };
    }
  }),
  definePanelCapability({
    id: "run.cancel",
    title: "Stop a run",
    summary: "Stops a run that is still going; it ends with what it has.",
    group: "Running",
    phrases: ["stop it", "cancel the run", "abort", "halt the run"],
    control: { view: automationStudioViewId.runtime, label: "Stop" },
    endpoints: [],
    fluxNode: true,
    arguments: [PROJECT, RUN],
    consequences: ["modify_existing"],
    invoke: async (_context, args) => runCallOutcome(await stopRuntimeRun(str(args, "runId")), "Stopped the run.", "The run could not be stopped.")
  }),
  definePanelCapability({
    id: "run.takeControl",
    title: "Take control of the page",
    summary: "Hands the page to you while a run is going, so you can sign in, solve a check or fix something by hand. FluxIQ touches nothing until you hand it back.",
    group: "Running",
    phrases: ["take control", "let me do it", "i will do this part", "hand it to me", "let me take over"],
    control: { view: automationStudioViewId.runtime, label: "Take control" },
    endpoints: [],
    fluxNode: true,
    arguments: [PROJECT, RUN],
    consequences: ["modify_existing"],
    invoke: async (_context, args) => runCallOutcome(await takeOverRuntimeRun(str(args, "runId")), "You have the page. The run holds until you hand it back.", "Control could not be handed over.")
  }),
  definePanelCapability({
    id: "run.resume",
    title: "Hand the page back",
    summary: "Hands the page back to FluxIQ after you acted on it, and the run goes on from where it was.",
    group: "Running",
    phrases: ["resume", "continue", "carry on", "keep going", "i am done", "give it back", "return control"],
    control: { view: automationStudioViewId.runtime, label: "Return control to FluxIQ" },
    endpoints: [],
    fluxNode: true,
    arguments: [PROJECT, RUN],
    consequences: ["modify_existing"],
    invoke: async (_context, args) => runCallOutcome(await handBackRuntimeRun(str(args, "runId")), "FluxIQ has the page again, and the run is going on.", "Control could not be handed back.")
  }),
  definePanelCapability({
    id: "run.progress",
    title: "Check on a run",
    summary: "Says whether a run is still going, or how it ended: achieved, out of budget, stopped, or waiting for you.",
    group: "Running",
    phrases: ["is it still running", "how is it going", "what is it doing", "is it paused", "run status"],
    control: { view: automationStudioViewId.runtime, label: "Run controls" },
    endpoints: [],
    fluxNode: true,
    arguments: [PROJECT, RUN],
    consequences: [],
    invoke: async (_context, args) => {
      const read = await readRuntimeRun(str(args, "runId"));
      if (!read.ok) return { status: "failed", summary: read.error, error: read.error };
      const { state } = read;
      return { status: "done", summary: state.result ? runEndingLine(state.result) : "It is still running.", payload: state };
    }
  }),
  definePanelCapability({
    id: "run.list",
    title: "List recent runs",
    summary: "Shows recent runs, newest first, with how each one ended.",
    group: "Running",
    phrases: ["what has run", "recent runs", "run history", "list the runs", "show me the runs"],
    control: { view: automationStudioViewId.runtime, label: "Run history" },
    endpoints: ["list-flow-runs"],
    arguments: [PROJECT, { name: "flowId", kind: "id", describe: "Narrow it to one Flow.", required: false, fromContext: "flowId" }],
    consequences: [],
    invoke: async (context, args) => panelCapabilityResult(
      await listRuntimeRuns(context.transport, {
        projectId: str(args, "projectId"),
        limit: RUNTIME_RUN_PAGE_SIZE,
        ...(args.flowId ? { flowId: str(args, "flowId") } : {})
      }),
      "Here are the recent runs.",
      "The runs could not be read."
    )
  }),
  definePanelCapability({
    id: "run.inspect",
    title: "Inspect a run",
    summary: "Reads one run in full: how it ended, what it produced, and where it went wrong.",
    group: "Running",
    phrases: ["what happened", "inspect the run", "why did it fail", "show me the run", "debug the run"],
    control: { view: automationStudioViewId.runtime, label: "Run detail" },
    endpoints: ["get-flow-run-detail"],
    arguments: [PROJECT, RUN],
    consequences: [],
    invoke: async (context, args) => panelCapabilityResult(
      await getRuntimeRunDetail(context.transport, { projectId: str(args, "projectId"), runId: str(args, "runId"), compact: true }),
      "Here is the run.",
      "The run could not be read."
    )
  }),
  definePanelCapability({
    id: "run.steps",
    title: "Walk through what a run did",
    summary: "Lists a run's steps in order, with what each was given and what it returned.",
    group: "Running",
    phrases: ["step by step", "what did it do", "the actions", "walk me through the run", "which step failed"],
    control: { view: automationStudioViewId.runtime, label: "Actions" },
    endpoints: ["list-flow-run-actions"],
    arguments: [PROJECT, RUN],
    consequences: [],
    invoke: async (context, args) => panelCapabilityResult(
      await listRuntimeRunActions(context.transport, { projectId: str(args, "projectId"), runId: str(args, "runId"), limit: RUNTIME_ACTION_PAGE_SIZE }),
      "Here is what the run did, step by step.",
      "The run's steps could not be read."
    )
  }),
  definePanelCapability({
    id: "run.audit",
    title: "Export a run's audit",
    summary: "Produces the full record of a run, for keeping or sending on.",
    group: "Running",
    phrases: ["export the run", "download the audit", "get the record", "audit trail"],
    control: { view: automationStudioViewId.runtime, label: "Export audit" },
    endpoints: ["export-flow-run-audit"],
    arguments: [PROJECT, RUN],
    consequences: [],
    invoke: async (context, args) => panelCapabilityResult(
      await exportRuntimeRunAudit(context.transport, { projectId: str(args, "projectId"), runId: str(args, "runId") }),
      "Here is the run's audit.",
      "The audit could not be exported."
    )
  }),
  definePanelCapability({
    id: "permission.revokeClient",
    title: "Revoke a paired browser's trust",
    summary: "Takes a paired browser off the trusted list so it can no longer act.",
    group: "Permissions",
    phrases: ["revoke", "untrust this browser", "remove the pairing", "disconnect the client"],
    control: { view: automationStudioViewId.clients, label: "Revoke trust" },
    endpoints: ["revoke-client-trust"],
    arguments: [{ name: "trustedClientId", kind: "id", describe: "The paired browser to revoke.", required: true }],
    // Core classes `revoke-client-trust` as authoring, not destructive: the
    // browser can be paired again, so nothing is gone for good and Core asks
    // for no PIN. A PIN sent here was never read.
    consequences: ["modify_existing"],
    invoke: async (context, args) => panelCapabilityResult(
      await context.transport.post("revoke-client-trust", { trustedClientId: str(args, "trustedClientId") }),
      "Revoked the browser's trust.",
      "The trust could not be revoked."
    )
  })
];

/** A run call's answer as an outcome the transcript can carry: its own words on success, the reason on a refusal. */
function runCallOutcome(answer: { ok: true } | { ok: false; error: string; retryable?: true }, done: string, failed: string): PanelCapabilityOutcome {
  return answer.ok ? { status: "done", summary: done } : { status: "failed", summary: answer.error || failed, error: answer.error || failed, ...(answer.retryable ? { retryable: true as const } : {}) };
}
