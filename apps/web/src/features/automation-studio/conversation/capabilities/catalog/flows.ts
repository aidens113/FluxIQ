// Making a Flow and saying what it is for: the first thing anybody asks the
// panel for, and the thing the chat window most obviously ought to be able to
// do.
//
// Building it is two capabilities rather than one because the choice is real:
// `flow.build` authors from the instruction alone, and `flow.explore` opens the
// site and builds from what actually worked there. A person who says "build it"
// gets the first; one who says "try it on the website" gets the second.
//
// `flow.improve` is the third door, and the one for a Flow that already has
// steps: the person says what should be different, that is saved as one more
// instruction on the Flow, and the Flow's FluxNode is run so it takes it in.
//
// All three are FluxNode runs of the Flow's FluxNode (`../../../fluxnode-runs`), through the SDK client with the
// panel session. None calls the old build endpoint: a FluxNode run is the only way to build.

import { authorFlowByRun, flowModelBinding, flowModelFromDetail, saveFlowGenerationInstruction, saveFlowImprovementInstruction, type FlowAuthoringAnswer } from "../../../authoring";
import { saveFlowInstruction } from "../../../instructions";
import { loadFlowSettingsDetail } from "../../../settings";
import { automationStudioViewId } from "../../../views";
import { definePanelCapability, panelCapabilityResult, type PanelCapability, type PanelCapabilityArgument } from "../contract";
import { PROJECT, FLOW, PIN } from "./argument";
import { str } from "./value";

/** What a build, exploration or improvement says once its run has ended: the run's own plain ending. */
function authoredOutcome(answer: FlowAuthoringAnswer, failed: string) {
  return answer.ok
    ? { status: "done" as const, summary: answer.line, payload: answer.result }
    : { status: "failed" as const, summary: answer.error || failed, error: answer.error || failed };
}

/** Where it starts: needed the first time, when the Flow keeps no start address of its own. */
const START: PanelCapabilityArgument = { name: "start", kind: "text", describe: "The website address it should start on. Needed the first time; left out, the one the Flow already keeps is used.", required: false };

export const FLOW_CAPABILITIES: readonly PanelCapability[] = [
  definePanelCapability({
    id: "flow.create",
    title: "Create a Flow",
    summary: "Makes a new, empty Flow in this project, ready to be described.",
    group: "Flows",
    phrases: ["new flow", "create a flow", "add a flow", "start a flow"],
    control: { view: automationStudioViewId.flowEditor, label: "New Flow" },
    endpoints: ["create-flow"],
    arguments: [PROJECT, { name: "name", kind: "text", describe: "What to call it.", required: true }],
    consequences: ["create_new"],
    invoke: async (context, args) => panelCapabilityResult(
      await context.transport.post("create-flow", { projectId: str(args, "projectId"), name: str(args, "name") }),
      "Created the Flow.",
      "The Flow could not be created."
    )
  }),
  definePanelCapability({
    id: "flow.describe",
    title: "Say what a Flow should do",
    summary: "Writes the instruction a Flow is built from, in your own words.",
    group: "Flows",
    phrases: ["describe the flow", "tell it what to do", "set the instruction", "write the instruction", "what should this flow do"],
    control: { view: automationStudioViewId.instructions, label: "Instruction" },
    endpoints: ["save-flow-generation-instruction"],
    arguments: [PROJECT, FLOW, { name: "instruction", kind: "text", describe: "What the Flow should achieve, in plain words.", required: true }],
    consequences: ["modify_existing"],
    invoke: async (context, args) => panelCapabilityResult(
      await saveFlowGenerationInstruction(context.transport, { projectId: str(args, "projectId"), flowId: str(args, "flowId"), instruction: str(args, "instruction") }),
      "Saved what this Flow should do.",
      "The instruction could not be saved."
    )
  }),
  definePanelCapability({
    id: "flow.build",
    title: "Build the Flow from its instruction",
    summary: "Runs the Flow's FluxNode from the instruction already saved on it, and waits for the run to end.",
    group: "Flows",
    phrases: ["build the flow", "generate the flow", "create the steps", "make it", "author the flow"],
    control: { view: automationStudioViewId.flowEditor, label: "Build from active instructions" },
    endpoints: [],
    fluxNode: true,
    arguments: [PROJECT, FLOW, START],
    consequences: ["modify_existing"],
    invoke: async (context, args) => authoredOutcome(
      await authorFlowByRun("build", { projectId: str(args, "projectId"), flowId: str(args, "flowId"), ...(args.start ? { start: str(args, "start") } : {}) }),
      "The Flow could not be built."
    )
  }),
  definePanelCapability({
    id: "flow.explore",
    title: "Build the Flow by exploring the site",
    summary: "Opens the real website and runs the Flow's FluxNode fresh, so the Flow is built from what actually worked, and waits for the run to end.",
    group: "Flows",
    phrases: ["explore the site", "try it on the website", "work it out live", "build it by exploring"],
    control: { view: automationStudioViewId.flowEditor, label: "Explore and build" },
    endpoints: [],
    fluxNode: true,
    arguments: [PROJECT, FLOW, START],
    consequences: ["modify_existing"],
    invoke: async (context, args) => authoredOutcome(
      await authorFlowByRun("explore", { projectId: str(args, "projectId"), flowId: str(args, "flowId"), ...(args.start ? { start: str(args, "start") } : {}) }),
      "The exploration could not be run."
    )
  }),
  definePanelCapability({
    id: "flow.improve",
    title: "Improve a Flow that already has steps",
    summary: "Says what an existing Flow should do differently, saves it as one more instruction, then runs the Flow's FluxNode so it takes the change in, and waits for the run to end.",
    group: "Flows",
    phrases: ["improve the flow", "change what it does", "make it also handle", "it should also", "fix it so that", "teach it to"],
    control: { view: automationStudioViewId.flowEditor, label: "Improve automation" },
    endpoints: ["get-flow-metadata-detail", "save-flow-instruction"],
    fluxNode: true,
    arguments: [
      PROJECT,
      FLOW,
      { name: "change", kind: "text", describe: "What the Flow should do differently, in plain words.", required: true },
      START
    ],
    consequences: ["modify_existing"],
    // The words are saved first because the run reads the Flow's active instructions. The Flow is read through its
    // metadata detail because the browser may not read a whole Flow document (`data-request-policy.ts`).
    invoke: async (context, args) => {
      const projectId = str(args, "projectId");
      const flowId = str(args, "flowId");
      const read = await loadFlowSettingsDetail(context.transport, { projectId, flowId });
      if (!read.ok) return panelCapabilityResult(read, "", "The Flow could not be read, so nothing was changed.");
      const binding = flowModelBinding(projectId, flowModelFromDetail(read.payload?.flow));
      if (!binding.ok) return { status: "failed", summary: "This Flow has no model key chosen. Choose one in the Flow's settings first.", error: "This Flow has no model key chosen." };
      const saved = await saveFlowImprovementInstruction(context.transport, { projectId, flowId, instruction: str(args, "change") });
      if (!saved.ok) return panelCapabilityResult(saved, "", "What should change could not be saved, so nothing was run.");
      return authoredOutcome(
        await authorFlowByRun("improve", { projectId, flowId, ...(args.start ? { start: str(args, "start") } : {}) }),
        "The improvement could not be run."
      );
    }
  }),
  definePanelCapability({
    id: "flow.instruct",
    title: "Add a standing instruction to a Flow",
    summary: "Records an instruction the Flow follows every time it runs.",
    group: "Flows",
    phrases: ["add an instruction", "always do this", "remember this rule", "add a rule"],
    control: { view: automationStudioViewId.instructions, label: "Add instruction" },
    endpoints: ["save-flow-instruction"],
    arguments: [
      PROJECT,
      FLOW,
      { name: "text", kind: "text", describe: "The instruction itself.", required: true },
      { name: "title", kind: "text", describe: "A short name for it. Left out, it is the instruction's opening words.", required: false }
    ],
    consequences: ["modify_existing"],
    // Core stores an instruction as a title and a body, and refuses one
    // without both ("Instruction title and body are required."). It never read
    // `text`, which is what this sent until 2026-09-28.
    invoke: async (context, args) => panelCapabilityResult(
      await saveFlowInstruction(context.transport, {
        projectId: str(args, "projectId"),
        flowId: str(args, "flowId"),
        title: str(args, "title").trim() || instructionTitle(str(args, "text")),
        body: str(args, "text")
      }),
      "Added the instruction.",
      "The instruction could not be added."
    )
  }),
  definePanelCapability({
    id: "flow.delete",
    title: "Delete a Flow",
    summary: "Removes the Flow and everything it holds. Asks you to re-enter your PIN first.",
    group: "Flows",
    phrases: ["delete the flow", "remove the flow", "get rid of this flow", "throw the flow away"],
    control: { view: automationStudioViewId.flowEditor, label: "Delete Flow" },
    endpoints: ["delete-flow"],
    arguments: [PROJECT, FLOW, PIN],
    consequences: ["delete"],
    invoke: async (context, args) => panelCapabilityResult(
      await context.transport.post("delete-flow", { projectId: str(args, "projectId"), flowId: str(args, "flowId"), authorizationPin: str(args, "authorizationPin") }),
      "Deleted the Flow.",
      "The Flow could not be deleted."
    )
  })
];

/** The opening words of an instruction, as the title a person would have given it. */
function instructionTitle(text: string): string {
  const firstLine = text.trim().split(/\r?\n/u)[0] ?? "";
  const sentence = firstLine.split(/(?<=[.!?])\s/u)[0] ?? firstLine;
  return sentence.length > 80 ? `${sentence.slice(0, 77).trimEnd()}...` : sentence;
}

