import { automationStudioFlowBootstrapCatalogNames } from "../../flow-authoring/bootstrap/plan/index.ts";
import type { AutomationStudioLlmTaskRequest } from "../harness/index.ts";
import { automationStudioLlmPlaceDescribedNodes } from "./described-nodes.ts";
import { automationStudioLlmEvidenceDecisionSchemaDrafts } from "../evidence-loop-decision.ts";
import { automationStudioLlmLiftDraftGuide } from "./draft-guide.ts";
import { automationStudioOverriddenText } from "../../run-overrides/index.ts";
import { automationStudioLlmTaskOutputSchema } from "./output-schema.ts";
import { automationStudioLlmTaskSystemPrompt } from "./system-prompt.ts";
import type { AutomationStudioLlmTaskAnswerTransport } from "./answer-transport.ts";

export type AutomationStudioLlmTaskMessage = { role: "system" | "user"; content: string };

/** A task's system and user messages, its answer asked for by `transport` (`./answer-transport.ts`). */
export function automationStudioLlmTaskMessages(request: AutomationStudioLlmTaskRequest, transport: AutomationStudioLlmTaskAnswerTransport = "json_object"): AutomationStudioLlmTaskMessage[] {
  return [
    { role: "system", content: automationStudioLlmTaskSystemPrompt(request, transport) },
    { role: "user", content: JSON.stringify(providerUserPayload(request, transport)) }
  ];
}
/**
 * The user message. For an evidence decision, everything that does not change
 * between one decision and the next sits before the evidence window, and
 * everything that does sits after it.
 *
 * **The order is the point, and it is load-bearing.** Every call of an evidence
 * loop is a fresh stateless request, so a provider's context cache is the only
 * thing that stops the same bytes being read and charged again on each one --
 * and a cache matches a *prefix*, so one varying value strands everything
 * behind it however constant that material is. The window is built in the
 * order things happened and a tool's result never leaves it
 * (`../context-window.ts`); only Core's own notes -- the history, the draft,
 * the budget -- are replaced, and they ride at its end
 * (`../decision-context/shown.ts`). So with nothing varying in front of it,
 * call N is a byte prefix of call N+1 up to the end of the last tool result
 * the two share, which for a build is nearly all of either. The one rewrite
 * is a result whose view of the target a newer result replaced: its view
 * becomes a reference (B1, `../context-window.ts`), which re-bills what was
 * sent after it. That is a true change of what the entry shows, and the only
 * one the window makes (t484 measured and holds it).
 *
 * Measured on `run-mup2i28c-6c7fc209` (2026-10-01), where this did not hold:
 * five decisions read 15,722 / 59,061 / 173,545 / 174,103 / 214,853 input
 * tokens and DeepSeek reported 0 / 1,024 / 14,976 / 15,360 / 1,792 of them
 * cached. Three values sat in front of the evidence and moved: `outputSchema`,
 * rebuilt whenever the offer changes (completion first offered, amending
 * offered, the wrap-up withdrawing the tools, the last decision withdrawing
 * amending), which cut the prefix inside the head; `flowBootstrap.routing`,
 * which gains a situation each time a call reaches a new page state and so cut
 * it straight after the node catalog; and the offered `tools`, withdrawn in the
 * wrap-up. The scripted build in `../evidence-loop/tests/request-prefix.test.ts`
 * holds the property.
 *
 * **W2, measured again (t193, `run-muqclqt5-b04525e8`, 2026-10-02).** With the
 * varying parts behind the window, every decision still read them uncached:
 * whatever follows the window follows its newest entry, so it misses on every
 * call however rarely it changes. They were two thirds of each decision's
 * misses -- the output schema (10k characters), the tools (6k) and the routing
 * context (2.8k at the first decision, 23k by the sixteenth). The routing
 * context changes only by gaining situations, which the build now places in
 * the window after the call each followed (`../../route-state/build-routing.ts`),
 * leaving a context that is constant: it goes in front. The tools change only
 * when withdrawn (once in that build): in front, a change costs one call's
 * miss of the window instead of every call paying for them. The output schema
 * stayed last (until t484, below): it changed three times in that build, and
 * each change in front of the window would cost the whole window.
 * Reconstructed on that run's requests, the decisions after the first send
 * 151k uncached tokens where they sent 228k.
 *
 * So, for an evidence decision: the task envelope and the output schema; the
 * instruction, the policy gates, the node catalog and a routing context that
 * lists no situations; the offered tools; then the evidence window; and after it only what varies --
 * the counter, a routing context that still lists its situations (a caller
 * that does not place them) and any reusable context. Nothing is removed or cut.
 *
 * **The output schema goes in front (t484, W1 of `run-mv62icw0-070f88ad`).**
 * It stayed behind the window on t193's measure, when it was 10k characters
 * and changed three times a build. A candidate build's schema is now 28,779
 * characters and was the same on all 19 of that build's decisions, yet behind
 * the window it was read uncached on every one: about $0.039, half the build.
 * So it sits where the one-shot request has always put it, ahead of `context`,
 * under the name the system prompt reads it by, with the head that never
 * changes: a decision whose offer changes misses the window once, and every
 * other decision reads it from cache. Measured over the recorded lab builds
 * (2026-10-01 to 10-12), the schema changed between 6.4% of consecutive
 * decisions on the evidence-guided path (136 of 2,113, all but 31 together
 * with the tools, which sit in front already) and 3.2% on the candidate path
 * (50 of 1,562). Behind the window it cost 25.8M and 36.7M uncached
 * characters; in front, the misses its changes cause come to 2.2M and 0.13M.
 *
 * A later edit that adds a key must put it on the correct side of the window,
 * and a key that varies per call belongs after it. Other task kinds are one
 * call each and keep their order.
 *
 * The catalog an evidence decision is shown is every node by name and what it
 * does (`nodeCatalog`, from the packet's `catalogNames`) and the note that says
 * how to read the rest, both in the constant head and never changed during a
 * build; and the full definitions of only the nodes the build asked
 * `core.describe_nodes` about or ran (`describedNodes`) -- user, 2026-10-01; a
 * run describes its node since t280. No definition is in the head: each is on
 * the window entry of the call that first described it (t289-G, W11), or on an
 * entry of its own (`./described-nodes.ts`, t869).
 *
 * The draft's guidance is in the head, from the first decision of a loop that drafts, and the rest of the draft after the window
 * (`./draft-guide.ts`, t869). Which entries of the window change is said in one
 * place (`../evidence-moves/evidence-that-moves.ts`).
 */
function providerUserPayload(request: AutomationStudioLlmTaskRequest, transport: AutomationStudioLlmTaskAnswerTransport): Record<string, unknown> {
  if (request.taskKind === "evidence_tool_decision" && request.context.evidenceLoop) return providerEvidenceDecisionPayload(request, request.context.evidenceLoop, transport);
  const context = request.taskKind === "flow_bootstrap" && request.context.flowBootstrap
    ? {
      schemaVersion: request.context.schemaVersion,
      ...(request.context.stage ? { stage: request.context.stage } : {}),
      projectId: request.context.projectId,
      flowId: request.context.flowId,
      instructions: request.context.instructions,
      flowBootstrap: providerFlowBootstrap(request.context.flowBootstrap),
      ...(request.context.reusableContext ? { reusableContext: request.context.reusableContext } : {})
    }
    : request.context;
  return {
    taskKind: request.taskKind,
    promptVersion: request.promptVersion,
    expectedOutput: request.expectedOutput,
    ...(automationStudioLlmTaskOutputSchema(request) ? { outputSchema: automationStudioLlmTaskOutputSchema(request) } : {}),
    context
  };
}

/** One evidence decision's user message: the output schema (where no decision tools carry it) and the constant head, the window, then everything that varies (see above). */
function providerEvidenceDecisionPayload(
  request: AutomationStudioLlmTaskRequest,
  loop: NonNullable<AutomationStudioLlmTaskRequest["context"]["evidenceLoop"]>,
  transport: AutomationStudioLlmTaskAnswerTransport
): Record<string, unknown> {
  const routing = request.context.flowBootstrap?.routing;
  // Constant once its situations are in the window; a context that still lists them grows, and goes after it.
  const routingInFront = routing !== undefined && routing.situations.length === 0;
  const outputSchema = transport === "decision_tools" ? undefined : automationStudioLlmTaskOutputSchema(request);
  const { guide, evidence } = automationStudioLlmLiftDraftGuide(automationStudioLlmPlaceDescribedNodes(request.context.flowBootstrap?.describedNodes ?? [], loop.evidence), automationStudioLlmEvidenceDecisionSchemaDrafts(loop.decisionSchema));
  return {
    taskKind: request.taskKind,
    promptVersion: request.promptVersion,
    expectedOutput: request.expectedOutput,
    // Rebuilt only when what is offered changes (completion, amending, tools): in front, one miss per change.
    ...(outputSchema ? { outputSchema } : {}),
    context: {
      schemaVersion: request.context.schemaVersion,
      ...(request.context.stage ? { stage: request.context.stage } : {}),
      projectId: request.context.projectId,
      flowId: request.context.flowId,
      instructions: request.context.instructions,
      // What the run may lastingly do, and what becomes of anything else: the
      // explorer decides whether to press with this, not only the diagnosis.
      // Fixed for the length of a loop, so it stays in the constant head.
      ...(request.context.policyGates ? { policyGates: request.context.policyGates } : {}),
      ...(request.context.flowBootstrap ? { flowBootstrap: providerEvidenceFlowBootstrap(request.context.flowBootstrap, routingInFront) } : {}),
      evidenceLoop: {
        // Withdrawn only in the wrap-up and after an ignored redirect.
        tools: loop.tools.map((tool) => ({
          toolId: tool.toolId,
          // The one place a tool's description reaches a model, so the one place a run's override applies; its input schema never does.
          description: automationStudioOverriddenText("tool", tool.toolId, tool.description),
          ...(tool.effect ? { effect: tool.effect } : {}),
          ...(tool.repeatPolicy ? { repeatPolicy: tool.repeatPolicy } : {})
        })),
        ...(guide ? { flowDraftGuide: guide } : {}),
        // The window, each newly described node's definition on the entry
        // that described it. Everything after it varies between one call and
        // the next, and nothing constant may follow it.
        evidence,
        iteration: loop.iteration
      },
      // Gains a situation whenever a call reaches a new page state.
      ...(routing && !routingInFront ? { routing } : {}),
      // Looked up again against each decision's fresh evidence.
      ...(request.context.reusableContext ? { reusableContext: request.context.reusableContext } : {})
    }
  };
}

/**
 * What a one-shot build is shown of its catalog context: where its Flow
 * starts, the whole catalog, and the routing context when the build has one.
 * It is one call with no tools, so it cannot ask for a definition and is shown
 * every one.
 *
 * `startLocation` comes first because it is the first thing the build has to
 * act on: it is not there, and nothing else it calls will work until it is.
 * The note beside it says so in words, because a bare address in a context
 * object is a fact and this is an instruction.
 */
function providerFlowBootstrap(context: NonNullable<AutomationStudioLlmTaskRequest["context"]["flowBootstrap"]>): Record<string, unknown> {
  const { nodeCatalog, catalogTruncated, catalogSelection, routing, startLocation } = context;
  return {
    ...(startLocation ? { startLocation, startLocationNote: FLOW_START_LOCATION_NOTE } : {}),
    nodeCatalog,
    catalogTruncated,
    catalogSelection,
    ...(routing ? { routing } : {})
  };
}

/**
 * What an evidence decision is shown of its catalog context: where its Flow
 * starts, every node by name, the note on reading them, and the routing context
 * when it is constant (`withRouting`; one that still lists its situations rides
 * after the window instead). The whole catalog,
 * `catalogTruncated` and `catalogSelection` are not sent: the names list every
 * node, and a definition is one `core.describe_nodes` call away. A packet built
 * without `catalogNames` -- a request assembled by hand -- has them derived from
 * its catalog by the same function, so the wire never carries the full catalog
 * to a decision.
 */
function providerEvidenceFlowBootstrap(
  context: NonNullable<AutomationStudioLlmTaskRequest["context"]["flowBootstrap"]>,
  withRouting: boolean
): Record<string, unknown> {
  const { nodeCatalog, catalogNames, routing, startLocation } = context;
  return {
    ...(startLocation ? { startLocation, startLocationNote: FLOW_START_LOCATION_NOTE } : {}),
    nodeCatalog: catalogNames ?? automationStudioFlowBootstrapCatalogNames(nodeCatalog),
    nodeCatalogNote: AUTOMATION_STUDIO_NODE_CATALOG_NOTE,
    ...(withRouting && routing ? { routing } : {})
  };
}

/**
 * How an evidence decision reads `nodeCatalog` and `describedNodes`, said once.
 * Constant, so it sits in the cached head; held under 300 characters by
 * `./tests/request-body.test.ts`.
 */
const AUTOMATION_STUDIO_NODE_CATALOG_NOTE =
  "nodeCatalog lists every node by id and what it does, by category. A node you run or ask core.describe_nodes about is described once, under describedNodes: on the result of the call that first did, or the first entry if earlier. Ask before a first run only for its parameters; never ask twice.";

/**
 * What `startLocation` means, said once.
 *
 * The build begins nowhere: the target it is to work on is not handed to it,
 * and every action is refused until the Flow has gone there. That is deliberate.
 * A Flow is assembled from the steps that ran, so a build that was handed its
 * page writes a Flow with no step that reaches one -- measured on 2026-09-23,
 * and the reason this field exists.
 *
 * Going there is no longer the model's first paid decision: the loop opens the
 * build by running the domain's arrival with startLocation, keeps that step as
 * the Flow's first, and shows its result as the first evidence entry
 * (`../evidence-loop.ts`, F31). The note used to say "nothing was opened for
 * you", and `run-muqc07fh-eeffbc86` spent 17k tokens on that navigation. It
 * still says what to do when the arrival failed, or a domain declared none.
 *
 * **The Flow may start where the work does (t195-w47).** In run
 * `run-musr9pv3-f4bf6256` the build was told the site's front page, worked
 * entirely at ~/friends/requests/, and its Flow kept every press of the journey
 * there. So the note says the first step may go straight to the address the
 * work begins at, once the build has seen it is stable, and that only the travel
 * goes: a dismissal may be needed on the next run however the Flow arrives.
 * The shortcut never overrides a route the person named (the user's rule, t195
 * w49): the note says so in words. Since D phase 2 (t273 S2) it is also held:
 * once the draft shows the route (`../../flow-draft/route-places/`), the model
 * says with `place` which steps are on each place, and the completion refuses
 * a Flow with a place no step is on, places out of order, or a first step
 * deeper than the start under a named route or one Core could not read as
 * unnamed (`../harness-options/draft-route.ts`). So the note asks for a step
 * on each place and the `place` claims, and says the shortcut stands only once
 * Core has read that the person named no route.
 * The completion admits that first step under the host's declared arrival
 * (t262, `flow-bootstrap/reachability/step-goes-to-location.ts`): the rerun
 * keeps the arrival node, its declared parameter now holds the deeper address,
 * and a deeper address on the same site agrees with the start location
 * (`flow-bootstrap/reachability/location-agreement.ts`), so no arrival is put
 * back in front of it.
 *
 * **A prepared entry is where its builder begins (t587).** A project builder
 * whose predecessors Core ran first opens with a look, not the arrival, and that
 * look's entry says `prepared: true` (`service/project-build/brief-ports.ts`).
 * The note told it to go to startLocation first, while the entry note said not
 * to redo what was done: A8 launch 6 (`run-mv85vjqo-4c022aec`, brief-2) was
 * told both. The note now says a prepared entry is the place to begin, never
 * to go to startLocation from it, and what to do if an act there is refused
 * `not_at_start_location`: go to the address of the page shown, which leaves
 * the build where it was.
 */
const FLOW_START_LOCATION_NOTE =
  "The build opened by going to startLocation: the first entry of your evidence is that step, and it is the Flow's first step, already kept. Only if that entry failed, or your evidence opens with neither it nor an entry Core prepared, must your first call be the node that goes there, with startLocation as its destination; every action is refused until it has run. "
  + "When your evidence opens instead with a look whose entry says prepared: true, Core already ran what comes before your part, and the page shown is where you begin: do not go to startLocation; if an action there is refused not_at_start_location, first go to the address of the page you are shown, then act. "
  + "Unless the person's instruction names a route to follow (pages, menus or links to go through: then follow it in that order and keep a step in the Flow on each place on it, and once the draft shows route, say with place which steps are on each), the Flow's first step may instead go straight to the address where the work begins, deeper on the same site: once you have seen that address is stable -- the same on every visit, with nothing in it that looks like a session, a token or a one-time value -- rerun step 1 with it, and drop the steps that only travelled there; the completion accepts that only once Core has read that the person named no route. "
  + "Keep every optional dismissal: a banner or popup may be there on the next run however the Flow arrives.";
