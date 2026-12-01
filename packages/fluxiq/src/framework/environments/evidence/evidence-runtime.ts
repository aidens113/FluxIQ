import type { EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { CORE_SHOW_MORE_TOOL_ID } from "../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, automationStudioLlmAtRunEnd, type AutomationStudioLlmEvidenceRuntimeBinding } from "../../../runtime/llm/index.ts";
import { environmentClientSession, environmentViewDigest } from "../views/index.ts";
import type { EnvironmentCallContext } from "./call-context.ts";
import { resolveEnvironmentPlanParameters } from "./plan-parameters.ts";
import { environmentRefusal } from "./refusal.ts";
import { runEnvironmentNodeCall } from "./run-node/index.ts";
import type { EnvironmentRunViews } from "./run-views.ts";
import { environmentShowMoreTool, runEnvironmentShowMore } from "./show-more/index.ts";

/**
 * The environment as Core's evidence loop sees it. Its actions are nodes of
 * the library (`runsNodes.runnable`, one `<environment>.<action>` per action),
 * which the model runs through Core's own `core.run_node`, the one path every
 * client's actions take, so drafting, written steps and replay are one path for
 * every client. Its one tool of its own is `core.show_more`, whose opening
 * answer is the view. The view is kept under `view` (each newer one replacing
 * the last), the environment's guidance is the system instructions, and node
 * ids the model wrote in a plan are made into identity records. A client's
 * `ref` is never part of an answer, and is denied as a key in case one ever were.
 *
 * What a model reads of any request is projected (`projectForModel`): a saved
 * identity record, or a node, that Core puts in model text from somewhere other
 * than a rendered view -- a saved Flow read back into a draft, a judge's trail,
 * a repair's feedback -- keeps only the attributes the environment shows, so a
 * value it never shows (declared without `showToModel`, undeclared, or secret on
 * its node) never reaches a model by any path.
 *
 * What the model was shown in a run (`views`) goes when the run ends: every
 * call that can show or resolve an id asks Core to have it released at the end
 * of the run the call belongs to (`automationStudioLlmAtRunEnd`). Two runs on
 * one Flow at once share it until the last of them ends.
 */
export function environmentEvidenceRuntime(context: EnvironmentCallContext, systemInstructions: NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["systemInstructions"]>): AutomationStudioLlmEvidenceRuntimeBinding {
  const { environment, names, store } = context;
  const shown = shownNames(environment.attributes);
  const holdRun = runReleases(context.views);
  return {
    domainId: names.domainId,
    deniedEvidenceKeys: ["ref"],
    projectForModel: (value) => modelValue(shown, value) as JsonObject,
    observedStateKeys: ["view"],
    systemInstructions,
    tools: [environmentShowMoreTool(environment)],
    runsNodes: { runnable: Object.keys(environment.actions).map((name) => names.action(name)) },
    async executeTool(input) {
      holdRun(input);
      if (input.toolId === CORE_SHOW_MORE_TOOL_ID) return runEnvironmentShowMore(context, input);
      if (input.toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID) return await runEnvironmentNodeCall(context, input);
      return environmentRefusal("environment.unknown_tool", `${input.toolId} is not a tool of ${environment.id}; its actions run through ${AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID}.`);
    },
    async captureStateDigest() {
      const session = environmentClientSession(environment, store);
      return session.ok ? environmentViewDigest(session.view) : undefined;
    },
    resolvePlanNodeParameters: (input) => {
      holdRun(input);
      return resolveEnvironmentPlanParameters(context, input);
    }
  };
}

/**
 * Holds a Flow's views for the run the current call belongs to, released when
 * the last run holding them ends. A call outside every run holds nothing; the
 * views it touches go when a run that touches them ends.
 */
function runReleases(views: EnvironmentRunViews): (scope: { projectId: string; flowId: string }) => void {
  const owner = {};
  const holding = new Map<string, number>();
  return ({ projectId, flowId }) => {
    const key = JSON.stringify([projectId, flowId]);
    const held = automationStudioLlmAtRunEnd(owner, key, () => {
      const left = (holding.get(key) ?? 1) - 1;
      if (left > 0) {
        holding.set(key, left);
        return;
      }
      holding.delete(key);
      views.release({ projectId, flowId });
    });
    if (held === "registered") holding.set(key, (holding.get(key) ?? 0) + 1);
  };
}

/** The keys an identity record (`{ attributes }`) or a node may hold; an object with `attributes` and only these is one of them. */
const NODE_KEYS: ReadonlySet<string> = new Set(["ref", "attributes", "actions", "secret", "children"]);

/** Where an attribute table starts inside text, such as a step written as one line of a Flow script. */
const ATTRIBUTES_IN_TEXT = /"attributes"\s*:\s*(?=\{)/gu;

/** The attributes the model is shown, in the table's declared order. */
function shownNames(attributes: EnvironmentNodeAttributes): readonly string[] {
  return Object.entries(attributes).filter(([, declaration]) => declaration.showToModel === true).map(([name]) => name);
}

/** A value as the model may read it: every record or node in it, at any depth and inside text, keeps only its shown attributes. */
function modelValue(shown: readonly string[], value: JsonValue): JsonValue {
  if (typeof value === "string") return modelText(shown, value);
  if (Array.isArray(value)) return value.map((each) => modelValue(shown, each));
  if (value === null || typeof value !== "object") return value;
  // A value that writes itself as JSON (a date) is projected as it would be sent.
  const toJSON = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJSON === "function") return modelValue(shown, toJSON.call(value) as JsonValue);
  const holder = holdsAttributes(value);
  const secret = new Set(holder && Array.isArray(value.secret) ? value.secret.filter((name): name is string => typeof name === "string") : []);
  const out: JsonObject = {};
  for (const [key, inner] of Object.entries(value)) {
    if (inner === undefined) continue;
    out[key] = holder && key === "attributes" ? shownAttributes(shown, secret, inner as JsonObject) : modelValue(shown, inner);
  }
  return out;
}

function holdsAttributes(value: JsonObject): boolean {
  const attributes = value.attributes;
  return typeof attributes === "object" && attributes !== null && !Array.isArray(attributes) && Object.keys(value).every((key) => NODE_KEYS.has(key));
}

function shownAttributes(shown: readonly string[], secret: ReadonlySet<string>, attributes: JsonObject): JsonObject {
  const out: JsonObject = {};
  for (const name of shown) {
    const value = attributes[name];
    if (Object.hasOwn(attributes, name) && !secret.has(name) && value !== undefined) out[name] = value;
  }
  return out;
}

/**
 * Text with every attribute table written in it as JSON cut to the shown
 * attributes. A table that cannot be read whole is withheld from where it
 * starts, never passed on as it was.
 */
function modelText(shown: readonly string[], text: string): string {
  if (!text.includes("\"attributes\"")) return text;
  let out = "";
  let from = 0;
  for (const match of text.matchAll(ATTRIBUTES_IN_TEXT)) {
    const open = match.index + match[0].length;
    if (open < from) continue;
    const end = objectEnd(text, open);
    const table = end === undefined ? undefined : parsedObject(text.slice(open, end));
    out += text.slice(from, open) + (table ? JSON.stringify(shownAttributes(shown, new Set(), table)) : "{}");
    from = end ?? text.length;
  }
  return out + text.slice(from);
}

/** Where the JSON object starting at `open` ends, or undefined when it never closes. */
function objectEnd(text: string, open: number): number | undefined {
  let depth = 0;
  let quoted = false;
  for (let at = open; at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === "\\") at += 1;
      else if (char === "\"") quoted = false;
    } else if (char === "\"") {
      quoted = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  return undefined;
}

/** The object `text` holds as JSON; undefined when it is not JSON or not an object, which the caller withholds. */
function parsedObject(text: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
