// The node library as one thing the model may do: run one of its nodes, now,
// against the live target.
//
// **Why this exists.** A build used to be offered exploration tools that were
// not the nodes the Flow is made of. Five invented verbs on one side --
// inspect, navigate, press, enter a field, detect a list -- and eighteen real
// output nodes on the other, and nothing joined them. So what the model proved
// while exploring was never what shipped, and a node could enter a Flow having
// never once been executed. The user's instruction was to delete that split:
// the exploratory output is to be the same nodes with the same parameters, so
// the Flow is assembled from steps that provably worked.
//
// **Why one tool rather than one tool per node.** The catalog is whatever the
// registry holds -- Core's built-ins, the domain's nodes, and whatever a host
// or a person registered afterwards -- and it has to stay that way: a node
// added later must appear here with nobody editing this file. One tool per node
// would mean the model's grammar grew a full JSON schema per node on every
// request, and a list this module would have to curate. So there is one verb,
// its argument names the node, and the names it may take are read from the
// registry at the moment the tool is built.
//
// **The names are the whole library.** The enumerated names here are every
// available node, as is the catalog the model is shown beside its evidence.
// Since 2026-10-01 an evidence decision is shown that catalog by name only, and
// the full definitions of just the nodes this build asked about or ran
// (`./describe-nodes.ts`, `./node-descriptions.ts`), each on the result of the
// call that first described it (`./described-nodes-key.ts`), so the
// description below tells the model where a node's definition is shown.
//
// **What the tool does not decide.** Whether a call looked or changed, what it
// should be recorded as, and whether it belongs in the result are properties of
// the call and not of this tool, so they come back on the execution result's
// `draft` (`../evidence-loop.ts`). That is why the tool declares
// `perCallEffect`.

import type { JsonObject } from "../../../../core/index.ts";
import { AUTOMATION_STUDIO_ACTION_CONSEQUENCES } from "../../../action-permission-requests/index.ts";
import type { AutomationStudioLlmEvidenceTool } from "../../evidence-loop.ts";
import { AUTOMATION_STUDIO_NODE_WRITE_KEY } from "../replay/replay.ts";

/** The one verb that runs a node from the library. */
export const AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID = "core.run_node";

/**
 * The class the worked example names.
 *
 * Read off the declared classes rather than written into the prose, so a class
 * renamed or removed in `action-permissions/` is a compile error here instead
 * of an example that teaches a word the gate no longer knows. The classes
 * themselves are the `consequences` enum, which the model is given whole, so
 * the prose no longer lists them (t235): a class added there reaches the model
 * through the schema with nobody editing this file.
 */
const PUBLISHING: (typeof AUTOMATION_STUDIO_ACTION_CONSEQUENCES)[number] = "send_or_publish";

// The description, rewritten for the names-only catalog (t235, user
// 2026-10-01): 1,990 characters before, against the 2,000 a provider accepts
// (`tests/run-node.test.ts`), and 1,490 after, which the test now holds under 1,500. What went is what the
// input schema already says -- the list of consequence classes, which is the
// enum, and `add`/`act`, which the decision schema describes beside the call
// (`../evidence-loop-decision.ts`). What came in is the two-step pattern: the
// model picks a name from the catalog and reads that node's definition before
// first using it. Since t280 (2026-10-06) running a node describes it
// (`./describing-failures.ts`), because the model rarely asked first, so the
// sentence says the definition arrives with the first run and asking is for a
// node whose parameters it does not know yet. Since t289-G (W11) that
// definition is shown on the first run's own result, not in
// `flowBootstrap.describedNodes`, so a describe never changes the request in
// front of the evidence window (`./describing-failures.ts`).
const DESCRIPTION = [
  "Run one node from the library against the live target, now, and get back what it really did: the same node, with the same parameters, that the finished Flow runs.",
  "flowBootstrap.nodeCatalog names every node; pick from those names. A node you run is described for you, under describedNodes in its first result. Give exactly the parameters its definition declares; for a node whose parameters you do not know yet, read it first with core.describe_nodes, several at once.",
  "Where a node acts on something you observed, name it under `target` as {\"handle\": \"<the handle the evidence printed, copied exactly>\"} and nothing else. Never write an address, a description or a guess of your own: a step that names something any other way is refused.",
  "A node that reads a repeating list names it the same way, by the handle of one of its lines as the evidence printed it: it finds the list itself, so nothing is detected first, and the rows it really returned are the read.",
  // A check is not a failure to try again. "Run again. A failure ends nothing"
  // is what a build read as permission to knock on a robot check until the
  // site locked it out (`run-munp80f5-c31ea417`); a page that needs a person
  // is now handed to one (`../../../automation-parking/person-needed-tool-calls.ts`), so the
  // model is told never to act on a check at all.
  "A failed node says what went wrong and how things now stand. A view that needs a person goes to the person: never press, type into or reload a check.",
  // A step may also be written, not run (t252): said on `write` itself, since
  // this description has 12 characters left under its 1,500.
  "Run a node that only reads -- a wait, an assertion -- to check, and one that acts to make the view do what the instruction needs. A step keeps the parameters it ran with.",
  // "only reads" earns its place: a build that had to collect a page of
  // products into a table read "leaves nothing behind" as a question about the
  // dataset it would produce, answered `create_new` for the node that reads the
  // list, and stopped to ask permission to read (`run-mueozmp8-348a2057`).
  // "or opens the reply form" is the one example a live build needed (t195-w18):
  // models declared `move_money` on the press that only opens a reply form.
  `Judge \`consequences\` for this node, not the Flow: [] when it only reads, and in one Flow the press that applies a filter or opens the reply form is [] and the press that sends the reply is ${PUBLISHING}.`
].join(" ");

/**
 * Writing a step rather than running it (t252, D1 and D8; user, 2026-10-02:
 * the model "should also be able/encouraged to build dynamic & smart flows
 * from what its gathered without going through every iteration"). The host
 * checks the step and freezes what it names, does nothing, and answers
 * `core.run_node.written` (`./replay.ts`); the decision parse reads `write`
 * as `add` (`../evidence-loop-decision.ts`). Said on the property rather than
 * in the description above, which is held under 1,500 characters.
 *
 * A written step does nothing until the Flow runs it, and no loop runs it on
 * the model's behalf before the model counts on it: answer-first has no dry run
 * and runs what was written only by a forward `core.run_flow` (`./flow.ts`), so
 * the words say that, and nothing about a test, which only some loops have.
 */
const WRITE_DESCRIPTION = "true: write this step into the Flow without running it. Nothing is done now: it is checked as a run would check it, frozen as written and added, and it does nothing until the Flow runs it, so run the Flow over it with core.run_flow before you count on what it does. "
  + "Use it once what you have seen is enough to know the node and its parameters, and prefer write for a lasting act on items a loop selects: running the Flow acts on exactly the items the Flow selects, and nothing is done that the Flow would not do. "
  + "Declare consequences as for a run.";

/**
 * The parameters, and the binding forms a step may hold in place of a value
 * (`../../flow-draft/binding-forms.ts`). A call that runs now may hold an input
 * or an earlier step's output too: it runs with the values they resolve to in
 * this run, and its step keeps the bindings
 * (`../../flow-authoring/draft/run-now-bindings.ts`, t1144). A row exists only
 * in a repeat's pass, so only a written step holds one.
 */
const PARAMETERS_DESCRIPTION = "That node's own parameters, exactly as its definition under describedNodes declares them. "
  + "Where a value comes from somewhere, hold a binding in its place, so the Flow takes it from there on every run: {\"$input\": \"<name>\"} for an input of the run, by the name core.inputs gives it, which becomes an input of the Flow "
  + "(a written step with no such input says {\"$input\": \"<name>\", \"test\": <the value to test with>}), "
  + "or {\"$step\": <n>, \"output\": \"<output id>\"} for an output of the earlier step n (add \"path\": \"<part>\" for part of it: a field by name, a row of a list by its number from 0, as \"0.code\"), "
  + "or, in a written step (write true) only, {\"$row\": \"<field>\"} for a field of the row a repeat is on. "
  + "A call that runs now is sent the values its bindings resolve to in this run, and its step keeps the bindings. Any other value is the step's own: write it as it is.";

/**
 * The run-node tool for one resolved library, or nothing when the library is
 * empty.
 *
 * `initial` is one call the caller takes responsibility for: the loop makes it
 * before the first paid decision, so the model's first question is asked with
 * the target already in front of it. Its node is not offered to the model. The caller writes that argument, not the
 * model, which is why it may be declared on a tool that can also act.
 *
 * `arrival` is the call that takes the target to where the Flow starts: the
 * node that goes somewhere, the parameter the destination is written into, and
 * the destination, which Core carries as given and never reads. It rides on
 * `initial` and is offered only when its node is in the library, so a node the
 * domain cannot run is never the call a build opens with. The loop then opens
 * with it instead of the look (`../evidence-loop.ts`), as the step the model
 * would otherwise have paid a decision to take (F31, `run-muqc07fh-eeffbc86`).
 */
export function automationStudioLlmRunNodeTool(input: {
  nodeIds: readonly string[];
  initial?: JsonObject;
  arrival?: { node: string; parameter: string; location: string };
}): AutomationStudioLlmEvidenceTool | undefined {
  // The node Core opens a round with (`initial`) is Core's own call, never the model's: there is no look command for the
  // model to ask for, the page below the evidence being the page now (page-diff D4). It stays runnable by Core, and is
  // left out of the enum the model copies from, so the offered list is the same at every decision of a run (D11).
  const coreOwn = typeof input.initial?.node === "string" ? input.initial.node : undefined;
  const all = [...new Set(input.nodeIds)].filter((id) => typeof id === "string" && id.length > 0).sort();
  // A library of that node alone keeps it: with nothing else to offer, the tool would vanish with the opening it carries.
  const nodeIds = all.some((id) => id !== coreOwn) ? all.filter((id) => id !== coreOwn) : all;
  if (!nodeIds.length) return undefined;
  // Every node is enumerated, however many (2026-09-30): past 400 the names
  // used to be left to the catalog.
  const node: JsonObject = { enum: [...nodeIds], description: "The node's id, copied exactly from the catalog." };
  return {
    toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
    description: DESCRIPTION,
    // The worst a call may do, which is what the offering gate reads. Each call
    // says for itself what it actually did.
    effect: "mutate",
    perCallEffect: true,
    // Which node a call runs: the key the loop's own bookkeeping reads, never sent to a provider (`../../evidence-loop.ts` strips it from every tool it offers).
    actionInputKey: "node",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["node", "parameters", "consequences"],
      properties: {
        node,
        parameters: { type: "object", description: PARAMETERS_DESCRIPTION },
        consequences: {
          type: "array",
          maxItems: 5,
          uniqueItems: true,
          items: { type: "string", enum: [...AUTOMATION_STUDIO_ACTION_CONSEQUENCES] },
          description: `What running this node would lastingly do. [] leaves nothing behind; a press that submits, orders, deletes or changes something saved names its class, such as ${PUBLISHING}, and is put to the person first.`
        },
        [AUTOMATION_STUDIO_NODE_WRITE_KEY]: { type: "boolean", description: WRITE_DESCRIPTION }
      }
    },
    ...(input.initial || arrivalFor(input.arrival, nodeIds).arrival ? { initialObservation: { input: input.initial ?? {}, ...arrivalFor(input.arrival, nodeIds) } } : {})
  };
}

/** The arrival as a call of this tool, when its node is one the library offers. */
function arrivalFor(arrival: { node: string; parameter: string; location: string } | undefined, nodeIds: readonly string[]): { arrival?: JsonObject } {
  if (!arrival || !arrival.parameter || !arrival.location || !nodeIds.includes(arrival.node)) return {};
  // Nothing lasting: going to a page changes no saved thing.
  return { arrival: { node: arrival.node, parameters: { [arrival.parameter]: arrival.location }, consequences: [] } };
}
