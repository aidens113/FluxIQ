// The chat on a real FluxNode service, end to end and provider-free (t1114 I-5): the lending library's real service
// with a scripted model (`framework/.../fluxnode/tests/library-lane.ts`), and over it the FluxNode service as a
// server builds one (given no start place, as the lane's own, since the library has no step that opens one). The
// conversations are bound to it and to the environments, which name the library's own runtime, never the web's.
// A test hands in the program registry it registered over the service (the API's handlers), and drives the chat
// through it, so every hop between a person's turn and the attempt is the real one; only the model and the site
// are scripted.

import { commandContext } from "../../../../framework/automation-service/service/conversation-requests/index.ts";
import type { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { createFluxNodeService, type FluxNodeCaller, type FluxNodeService } from "../../../../framework/automation-service/service/fluxnode/index.ts";
import { fluxNodeLane } from "../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { caller as modelCaller } from "../../../../framework/automation-service/tests/service-bootstrap/tests/fixtures.ts";
import { AutomationStudioRuntimeBundles } from "../../../automation-runtimes/index.ts";
import type { AutomationStudioFlowTaskProcessing } from "../../../flow-authoring/draft/index.ts";
import { AUTOMATION_STUDIO_CONVERSATION_COMMANDS, automationStudioConversationCommandWork, executeAutomationStudioConversationCommand, type AutomationStudioConversationCommandActor, type AutomationStudioConversationCommandRegistry } from "../../commands/index.ts";
import { automationStudioConversationEnvironmentsOf } from "../environments.ts";

/** The library's domain: its nodes, and the projects that may hold Flows made of them. */
export const CHAT_WORLD_DOMAIN = "library";

/** The runtime the library's environment names: neither the web nor any runtime Core knows. */
export const CHAT_WORLD_RUNTIME = "library";

/**
 * Where the person is when they ask: the library's own address, where its saved steps replay from
 * (`answer-first/tests/fake-library.ts`). Another start is another place, and a saved Flow is explored again there.
 */
export const CHAT_WORLD_START = "library://account";

/** What the chat's reading of a request for the loans declares about its data, as a real reading declares it with the decision. */
export const CHAT_WORLD_PROCESSING: AutomationStudioFlowTaskProcessing = { process: { columns: ["title", "due"] } };

/** How many model calls past an armed script a run may make before the world stops it, as a person would press Stop. */
const PAST_THE_SCRIPT = 6;

export type ChatWorld = Awaited<ReturnType<typeof chatWorld>>;

/**
 * One Core on the library, its FluxNode service, a person's project and thread, and the conversations bound to
 * both. `registryOf` is the program registry the test registers the API's handlers on, over this service.
 */
export async function chatWorld(cleanups: (() => Promise<void>)[], options: {
  registryOf: (service: AutomationStudioService) => AutomationStudioConversationCommandRegistry;
  actor: AutomationStudioConversationCommandActor;
  /**
   * The FluxNode service starts each run at its spec's start, as Core's default does. Absent, a run is given no start
   * place, as the lane's own service, since the library has no step that opens one and so cannot save a Flow that has.
   */
  startsAtSpecStart?: boolean;
}) {
  const lane = await fluxNodeLane(cleanups);
  const service: AutomationStudioService = lane.service;
  // As the lane's own service: the library has no step that opens a start place, so a run is given none, and its task is
  // keyed by its words and an empty origin, as the library's own address (`library://account`) gives one anyway.
  const made = () => createFluxNodeService({ service, domainId: CHAT_WORLD_DOMAIN, modelCaller: modelCaller(), ...(options.startsAtSpecStart ? {} : { startLocationOf: () => undefined }), personWaitMs: 60_000 });
  let fluxNodes: FluxNodeService = made();
  cleanups.unshift(async () => {
    await automationStudioConversationCommandWork.idle();
    await fluxNodes.close?.();
  });
  const environments = new AutomationStudioRuntimeBundles({ runtime: CHAT_WORLD_RUNTIME });
  // The conversations reach whichever service is current, as a restarted server's are bound to its new one.
  service.conversations.bindFluxNodes({
    start: async (caller, request) => await fluxNodes.start(caller, request),
    get: async (caller, runId) => await fluxNodes.get(caller, runId),
    list: async (caller, query) => await fluxNodes.list(caller, query)
  }).bindEnvironments(automationStudioConversationEnvironmentsOf(environments, service.projects));
  // A run its script cannot finish would go on to its purse: past the script, the world stops every run still going.
  let armed = { at: 0, allowed: Number.POSITIVE_INFINITY };
  const OWNER = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" } as const;
  const guard = setInterval(() => {
    if (lane.requests.length - armed.at <= armed.allowed) return;
    armed = { at: lane.requests.length, allowed: Number.POSITIVE_INFINITY };
    void fluxNodes.list(OWNER, { limit: 50, state: "running" }).then(async (listed) => {
      if (listed.ok) for (const run of listed.value.runs) await fluxNodes.stop(OWNER, run.runId, {});
    });
  }, 100);
  cleanups.unshift(async () => { clearInterval(guard); });
  /** Sets the model's script for the runs that follow (`library-lane.ts` `arm`), and how far past it a run may go. */
  const arm: typeof lane.arm = (given = {}) => {
    armed = { at: lane.requests.length, allowed: (given.script?.length ?? 0) + (given.judge?.length ?? 0) + PAST_THE_SCRIPT };
    return lane.arm(given);
  };
  const registry = options.registryOf(service);
  // The person's project is in the library's domain, whose nodes its Flows are made of; their requests are scoped to it.
  const project = await service.createProject({ name: "Ana's work", domainId: CHAT_WORLD_DOMAIN });
  const scope = { domainId: CHAT_WORLD_DOMAIN };
  const { conversationId } = await service.conversations.openConversation({ projectId: project.id, subject: { kind: "project", id: project.id }, title: null });

  /** A person's turn running `capabilityId`: their words and Core's answer in the thread, the context made from the request. Not awaited to the work's end. */
  const ask = async (capabilityId: string, args: Record<string, unknown>, words: string, reading: { processing?: AutomationStudioFlowTaskProcessing } = { processing: CHAT_WORLD_PROCESSING }) => {
    await service.conversations.appendTurn({ projectId: project.id, conversationId, text: words, actorId: options.actor.userId });
    const answer = await service.conversations.appendAutomationTurn({ projectId: project.id, conversationId, text: "On it.", ask: null, attachment: null });
    const context = commandContext({ registry, service }, { scope, actor: options.actor }, { projectId: project.id, conversationId, startLocation: CHAT_WORLD_START, ...(reading.processing === undefined ? {} : { taskProcessing: reading.processing }) });
    if (!context) throw new Error("no context for the request");
    return await executeAutomationStudioConversationCommand({ command: AUTOMATION_STUDIO_CONVERSATION_COMMANDS.get(capabilityId)!, context: { ...context, answerTurnId: answer.turnId }, arguments: args });
  };
  /** The same, and then the work's end: its closing line is in the thread. */
  const say = async (capabilityId: string, args: Record<string, unknown>, words: string, reading?: { processing?: AutomationStudioFlowTaskProcessing }) => {
    const execution = await ask(capabilityId, args, words, reading);
    await automationStudioConversationCommandWork.idle();
    const unreported = automationStudioConversationCommandWork.takeUnreported();
    if (unreported.length) throw new Error(`the work could not be told: ${String(unreported[0])}`);
    return execution;
  };
  const lastTurn = async () => (await service.conversations.getConversation({ projectId: project.id, conversationId }))?.turns.at(-1);
  /** A program call as the person, as their client makes it. */
  const call = (endpoint: string, payload: Record<string, unknown>) => registry.call({ programId: "automation-studio", endpoint, scope, actor: options.actor, payload }) as Promise<{ ok: boolean; payload?: any; error?: string; errorCode?: string }>;
  /** Reads a run until it has ended, as a client following it would. */
  const ended = async (caller: FluxNodeCaller, runId: string) => {
    for (;;) {
      const read = await fluxNodes.get(caller, runId);
      if (!read.ok) throw new Error(`the run could not be read: ${JSON.stringify(read.refusal)}`);
      if (read.value.result) return read.value.result;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  /** The FluxNode service made again over the same Core, as a restarted server makes it: its registries read back from the Flows. */
  const restartFluxNodes = async () => {
    await fluxNodes.close?.();
    fluxNodes = made();
  };
  return { lane, service, get fluxNodes() { return fluxNodes; }, restartFluxNodes, registry, project, conversationId, ask, say, lastTurn, call, ended, arm, payers: lane.payers };
}
