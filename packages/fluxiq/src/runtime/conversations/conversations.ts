// Conversations for the Automation Studio service.
//
// Reached through the service's `conversations` field, the way run datasets
// are, so the frozen facade gains no members. Every call opens the project's
// conversation store and closes it before returning; nothing is held between
// calls, because a thread that is only read when someone asks needs no
// residency and a parked run is waiting on a row, not on a process.
//
// Ids are minted here rather than by callers. A turn a run posts and a turn a
// person posts are the same kind of thing and must not be told apart by the
// shape of their ids, and the mutation id each write runs under is derived
// from the row's own id, so a retried write replays instead of duplicating.

import { createHash, randomUUID } from "node:crypto";
import type { AutomationStudioProjectDatabasePool } from "../../framework/persistence/automation/index.ts";
import type { AutomationStudioPanelCapability } from "../../framework/automation-service/panel-capabilities/index.ts";
import { automationStudioConversationParkingPort, type AutomationStudioParkingPort } from "../automation-parking/index.ts";
import type { AutomationStudioConversationAnswerKind, AutomationStudioConversationAsk } from "./ask.ts";
import { AutomationStudioProjectConversationStore } from "./store.ts";
import { currentAutomationStudioConversation } from "./context/index.ts";
import { automationStudioConversationTitleFromMessage } from "./title-from-message.ts";
import {
  automationStudioConversationCommandWork,
  automationStudioConversationEffectiveCaller,
  type AutomationStudioConversationEffectiveCaller,
} from "./commands/index.ts";
import type { AutomationStudioConversation, AutomationStudioConversationStatus, AutomationStudioConversationSubject, AutomationStudioConversationThread } from "./thread.ts";
import type { AutomationStudioConversationAttachment, AutomationStudioConversationTurn } from "./turn.ts";
import {
  interpretAutomationStudioConversationTurn,
  automationStudioConversationKnownTaskReading,
  respondToAutomationStudioConversationTurn,
  automationStudioConversationSaysWhatToDo,
  automationStudioConversationModelTranscript,
  type AutomationStudioConversationInstructionAnswer,
  type AutomationStudioConversationInstructionRequest,
  type AutomationStudioConversationModel,
  type AutomationStudioConversationModelTurn,
  type AutomationStudioConversationOnScreen,
  type AutomationStudioConversationWaitingAsk
} from "./instructions/index.ts";
import {
  automationStudioConversationWriter,
  type AutomationStudioConversationAutomationTurnRequest,
  type AutomationStudioConversationOpenRequest,
  type AutomationStudioConversationWriter
} from "./writer.ts";
import { automationStudioConversationWholeThread } from "./whole-thread.ts";
import { automationStudioConversationPersonWords } from "./person-words.ts";
import { AutomationStudioConversationRefusal } from "./refusal.ts";
import { AutomationStudioConversationSignalHub } from "./signals/index.ts";
import { automationStudioConversationBoundFluxNodes, automationStudioConversationFluxNodeCaller, type AutomationStudioConversationCommandFluxNodes, type AutomationStudioConversationEnvironments, type AutomationStudioConversationFluxNodes } from "./fluxnodes/index.ts";

const STORAGE_UNAVAILABLE = "Conversations require project storage.";

export type AutomationStudioConversationListRequest = {
  projectId: string;
  subject?: AutomationStudioConversationSubject | undefined;
  status?: AutomationStudioConversationStatus | undefined;
  limit?: unknown;
};

export type AutomationStudioConversationReadRequest = {
  projectId: string;
  conversationId: string;
  sinceTurnId?: string | undefined;
  limit?: unknown;
};

/** A person's own turn, written through the API. */
export type AutomationStudioConversationPersonTurnRequest = {
  projectId: string;
  conversationId: string;
  text: string;
  actorId?: string | undefined;
  attachment?: AutomationStudioConversationAttachment | undefined;
};

export type AutomationStudioConversationAnswerRequest = {
  projectId: string;
  askId: string;
  kind: AutomationStudioConversationAnswerKind;
  value?: string | undefined;
  actorId?: string | undefined;
  /** Supply one to force a distinct write; the default replays an exact resend and lets anything else reach the store's refusal. */
  mutationId?: string | undefined;
};

/**
 * What a turn's attachment actually is, when something can serve it. The thread
 * stores a `kind` and a `ref` and renders nothing, so resolving the reference
 * into a payload belongs to whatever owns the thing referred to -- a dataset
 * page, a stored object, a run's detail. Core wires one of these in; without
 * one, asking for an attachment's payload says so rather than answering with
 * nothing.
 */
export type AutomationStudioConversationAttachmentResolver = (input: {
  projectId: string;
  conversationId: string;
  turnId: string;
  attachment: AutomationStudioConversationAttachment;
}) => Promise<unknown>;

export type AutomationStudioConversationAttachmentRequest = {
  projectId: string;
  conversationId: string;
  turnId: string;
};

/** A turn's attachment and, when a resolver is configured, what it refers to. */
export type AutomationStudioConversationAttachmentAnswer = {
  attachment: AutomationStudioConversationAttachment;
  payload: unknown;
};

/** A parking port bound to one subject's thread: where a run's questions go and where their answers come back from. */
export type AutomationStudioConversationParkingRequest = {
  projectId: string;
  subject: AutomationStudioConversationSubject;
  /** How often the thread is re-read while a run waits. The default suits a person answering; a test shortens it. */
  pollIntervalMs?: number;
};

/** A person's new name for one of the project's threads. */
export type AutomationStudioConversationRenameRequest = {
  projectId: string;
  conversationId: string;
  title: string;
};

/** Removing one of the project's threads. */
export type AutomationStudioConversationDeleteRequest = {
  projectId: string;
  conversationId: string;
};

export type AutomationStudioConversationWriterRequest = {
  projectId: string;
  subject: AutomationStudioConversationSubject;
  title?: string | null;
  conversationId?: string;
};

export class AutomationStudioConversations {
  /** False without a project database pool. Every method then throws, because there is nowhere for a thread to live. */
  readonly available: boolean;

  /**
   * Where a reader hears that one of a project's threads changed, once each
   * write here has committed: a turn (a person's or Core's), an ask answered
   * or expired, a thread opened, renamed or deleted. The panel's change stream
   * listens here so a turn a run writes reaches the person by push. In-process
   * only (`./signals/hub.ts`).
   */
  readonly signals = new AutomationStudioConversationSignalHub();

  /**
   * Who to wake when an ask is settled in this process. A run waiting on a
   * question is waiting on a row, and polling that row is the only way to see
   * an answer written by another process -- but an answer written by this one
   * is already here, and making the run wait out a poll interval for news it
   * could have had immediately is latency for nothing.
   */
  private readonly askSettledListeners = new Map<string, Set<() => void>>();

  /**
   * The model a person's message is read with, or null. Null is not a dead
   * chat window: the words are matched to the closest capability by Core
   * itself, and the thread says so.
   */
  private model: AutomationStudioConversationModel | null = null;

  /**
   * Where the bound domain's own system instructions are read, when a person's
   * message is read. Asked per message rather than copied once, so a runtime
   * bound after this collaborator was made -- which is how a host binds it --
   * is the one the model is told about.
   */
  private domainInstructions: () => string | undefined = () => undefined;

  /**
   * The FluxNode service work the chat asks for runs through (t1114 I-10), or null before the host binds it.
   * Null is not a quiet fallback: every command that starts work then says plainly that nothing was started.
   */
  private fluxNodePort: AutomationStudioConversationFluxNodes | null = null;

  /** The environments that name the runtime a project's work runs in (`fluxnodes/environments.ts`), or null before the host binds them. */
  private environments: AutomationStudioConversationEnvironments | null = null;

  constructor(
    private readonly pool: AutomationStudioProjectDatabasePool | undefined,
    private readonly resolveAttachment?: AutomationStudioConversationAttachmentResolver
  ) {
    this.available = pool !== undefined;
  }

  /** The project's threads, most recently touched first. */
  listConversations(input: AutomationStudioConversationListRequest): Promise<AutomationStudioConversation[]> {
    return this.withStore(input.projectId, (store) =>
      store.listConversations({
        ...(input.subject === undefined ? {} : { subjectKind: input.subject.kind, subjectId: input.subject.id }),
        ...(input.status === undefined ? {} : { status: input.status }),
        limit: input.limit
      })
    );
  }

  /** One thread, with everything after `sinceTurnId` when a reader already holds part of it. */
  getConversation(input: AutomationStudioConversationReadRequest): Promise<AutomationStudioConversationThread | null> {
    return this.withStore(input.projectId, (store) =>
      store.getConversation({
        conversationId: input.conversationId,
        ...(input.sinceTurnId === undefined ? {} : { sinceTurnId: input.sinceTurnId }),
        limit: input.limit
      })
    );
  }

  /**
   * The person's own words that Core's turn `answerTurnId` answered, whole and
   * as written (`person-words.ts`), and whether they say what to do beyond
   * asking for `capability` (`instructions/says-what-to-do.ts`); null when no
   * person turn comes before it. What a command started from a chat message
   * saves as its instruction (t349).
   */
  async personWords(input: { projectId: string; conversationId: string; answerTurnId: string; capability: Pick<AutomationStudioPanelCapability, "title" | "phrases"> }): Promise<{ text: string; saysWhatToDo: boolean } | null> {
    const text = await this.withStore(input.projectId, (store) => automationStudioConversationPersonWords((page) => store.getConversation(page, { decisions: true }), input.conversationId, input.answerTurnId));
    return text === null ? null : { text, saysWhatToDo: automationStudioConversationSaysWhatToDo(input.capability, text) };
  }

  /** One ask by id, or null when the project holds no such ask. */
  getAsk(input: { projectId: string; askId: string }): Promise<AutomationStudioConversationAsk | null> {
    return this.withStore(input.projectId, (store) => store.getAsk(input.askId));
  }

  /**
   * A turn's attachment, with what it refers to when a resolver is given, by
   * the caller or at construction. Null when the thread holds no such turn, or
   * the turn shows nothing. Throws, rather than answering an empty payload, when
   * nothing here can serve the reference: a reader must be able to tell "shows
   * nothing" from "shows something this deployment cannot fetch".
   */
  async getAttachment(input: AutomationStudioConversationAttachmentRequest, resolve: AutomationStudioConversationAttachmentResolver | undefined = this.resolveAttachment): Promise<AutomationStudioConversationAttachmentAnswer | null> {
    const turn = await this.withStore(input.projectId, (store) => store.getTurn(input.conversationId, input.turnId));
    if (!turn || !turn.attachment) return null;
    if (!resolve) throw new Error(`This deployment cannot serve a conversation attachment of kind ${turn.attachment.kind}.`);
    const attachment = turn.attachment;
    return { attachment, payload: await resolve({ projectId: input.projectId, conversationId: input.conversationId, turnId: input.turnId, attachment }) };
  }

  /**
   * The subject's thread: the one `conversationId` names, or the subject's own
   * open thread, or a new one.
   *
   * Resolving the subject to a thread is the point. A run raises a permission
   * ask from the gate and posts a progress turn from the executor, and those
   * are two call sites with no id between them; without this each would open a
   * thread of its own and the person would be shown one run as three
   * conversations. So an open thread for the subject is continued rather than
   * duplicated, and a resolved one is left resolved -- the next thing said
   * about that subject starts a new thread.
   *
   * `fresh` is a person's New chat: a new open thread whatever is open, and
   * the one Core continues afterwards, since it is the subject's most recently
   * touched open thread. The thread it leaves stays open and listed.
   */
  openConversation(input: AutomationStudioConversationOpenRequest): Promise<AutomationStudioConversation> {
    return this.withStore(input.projectId, async (store) => {
      if (input.conversationId === undefined && input.fresh !== true) {
        // Work the chat started speaks in the chat. A build's question is
        // raised on the Flow's subject by code that knows nothing of the chat;
        // inside the thread's ambient context (`context/`) it is the thread the
        // person is typing in that is continued, not a second one about the Flow.
        const ambient = currentAutomationStudioConversation(input.projectId);
        const thread = ambient ? await store.getConversation({ conversationId: ambient.conversationId, limit: 1 }) : null;
        if (thread && thread.conversation.status === "open") return thread.conversation;
        const [open] = await store.listConversations({ subjectKind: input.subject.kind, subjectId: input.subject.id, status: "open", limit: 1 });
        if (open) return open;
      }
      const conversationId = input.conversationId ?? `conversation.${randomUUID()}`;
      return this.signalled(input.projectId, await store.openConversation({
        mutationId: `conversation.open:${conversationId}`,
        conversationId,
        subjectKind: input.subject.kind,
        subjectId: input.subject.id,
        title: input.title
      }));
    });
  }

  /** Gives a thread a person's own name. Refused by code when the project holds no such thread (`./refusal.ts`). */
  renameConversation(input: AutomationStudioConversationRenameRequest): Promise<AutomationStudioConversation> {
    return this.withStore(input.projectId, async (store) =>
      this.signalled(input.projectId, await store.renameConversation({ mutationId: `conversation.rename:${randomUUID()}`, conversationId: input.conversationId, title: input.title }))
    );
  }

  /**
   * Removes a thread with everything said and asked in it. Refused while work
   * started from the thread in this process is still running, because it writes
   * its ending there, and (by the store, in the same transaction as the removal)
   * while an ask in it parks a run. A run the thread is linked to elsewhere is
   * the caller's to rule out first (`conversation-requests/delete.ts` in the
   * service). Each removal is its own mutation: a thread opened again under the
   * same id must be removable again, which a replayed record would not do.
   */
  deleteConversation(input: AutomationStudioConversationDeleteRequest): Promise<{ deleted: true; conversationId: string }> {
    if (automationStudioConversationCommandWork.busy(input)) return Promise.reject(new AutomationStudioConversationRefusal("conversation_run_active"));
    return this.withStore(input.projectId, async (store) => this.signalled(input.projectId, await store.deleteConversation({ mutationId: `conversation.delete:${randomUUID()}`, conversationId: input.conversationId })));
  }

  /** A turn Core itself writes: what a run, a build or a node says, and the ask it raises. */
  appendAutomationTurn(input: AutomationStudioConversationAutomationTurnRequest): Promise<AutomationStudioConversationTurn> {
    const turnId = `turn.${randomUUID()}`;
    return this.withStore(input.projectId, async (store) =>
      this.signalled(input.projectId, await store.appendTurn({
        mutationId: `conversation.turn:${turnId}`,
        conversationId: input.conversationId,
        turnId,
        author: "automation",
        text: input.text,
        ask: input.ask,
        attachment: input.attachment,
        ...(input.decision === undefined ? {} : { decision: input.decision })
      }))
    );
  }

  /** A turn the person writes, through the API. */
  appendTurn(input: AutomationStudioConversationPersonTurnRequest): Promise<AutomationStudioConversationTurn> {
    const turnId = `turn.${randomUUID()}`;
    return this.withStore(input.projectId, async (store) => {
      const turn = await store.appendTurn({
        mutationId: `conversation.turn:${turnId}`,
        conversationId: input.conversationId,
        turnId,
        author: "person",
        text: input.text,
        actorId: input.actorId ?? null,
        attachment: input.attachment ?? null
      });
      await this.nameFromFirstMessage(store, input.conversationId, input.text);
      // One signal for the turn and the name it may have given the thread.
      return this.signalled(input.projectId, turn);
    });
  }

  /** A thread nobody named takes its first message as its name, so threads of one project are told apart. Never fails the message. */
  private async nameFromFirstMessage(store: AutomationStudioProjectConversationStore, conversationId: string, text: string): Promise<void> {
    const title = automationStudioConversationTitleFromMessage(text);
    if (!title) return;
    try {
      const thread = await store.getConversation({ conversationId, limit: 1 });
      if (!thread || thread.conversation.title) return;
      await store.renameConversation({ mutationId: `conversation.rename:${randomUUID()}`, conversationId, title });
    } catch {
      /* best-effort: the name is a convenience and the message is already saved */
    }
  }

  /** The session a request's model calls and commands run under: the actor's own, the request's own. */
  callerFor(actor: { userId: string; sessionId: string }): AutomationStudioConversationEffectiveCaller {
    return automationStudioConversationEffectiveCaller(actor);
  }

  /** The thread's asks still waiting for an answer, oldest first, wherever in the thread they sit. */
  pendingAsks(input: { projectId: string; conversationId: string }): Promise<AutomationStudioConversationAsk[]> {
    return this.withStore(input.projectId, async (store) => {
      const turns = await store.turnsWithPendingAsks(input.conversationId);
      return turns.flatMap((turn) => (turn.ask && turn.ask.status === "pending" ? [turn.ask] : []));
    });
  }

  /** One turn by id, or null when the thread does not hold it. */
  getTurn(input: { projectId: string; conversationId: string; turnId: string }): Promise<AutomationStudioConversationTurn | null> {
    return this.withStore(input.projectId, (store) => store.getTurn(input.conversationId, input.turnId));
  }

  /** The thread's last `count` turns, oldest first: what the panel assistant reads a project thread back as (`assistant/store/project-threads.ts`). */
  recentTurns(input: { projectId: string; conversationId: string; count: number }): Promise<AutomationStudioConversationTurn[]> {
    return this.withStore(input.projectId, (store) => store.recentTurns(input.conversationId, input.count));
  }

  /** The last turn a person wrote before `turnId`, or null when the thread holds none or not `turnId`. */
  personTurnBefore(input: { projectId: string; conversationId: string; turnId: string }): Promise<AutomationStudioConversationTurn | null> {
    return this.withStore(input.projectId, (store) => store.personTurnBefore(input.conversationId, input.turnId));
  }

  /** Connects the model a person's message is read with. Null disconnects it. */
  bindModel(model: AutomationStudioConversationModel | null): this {
    this.model = model;
    return this;
  }

  /**
   * Connects the FluxNode service the chat's work runs through (t1114 I-10): the process's one service, bound by
   * the host (`programs/_shared/runtime.ts`). Null disconnects it.
   */
  bindFluxNodes(port: AutomationStudioConversationFluxNodes | null): this {
    this.fluxNodePort = port;
    return this;
  }

  /**
   * Connects the environments that say which runtime a project's work runs in (t1113's runtime-bundle registry, read
   * for the project's domain: `automationStudioConversationEnvironmentsOf`). Null disconnects them, and no runtime is named.
   */
  bindEnvironments(environments: AutomationStudioConversationEnvironments | null): this {
    this.environments = environments;
    return this;
  }

  /** The FluxNode service bound to the person a request runs as (I-5), with the environments: what a command's context holds. */
  fluxNodesFor(actor: { userId: string; sessionId: string }): AutomationStudioConversationCommandFluxNodes {
    return automationStudioConversationBoundFluxNodes(this.fluxNodePort, automationStudioConversationFluxNodeCaller(actor, automationStudioConversationEffectiveCaller(actor).paired), this.environments);
  }

  /**
   * Connects the bound domain's system instructions, already checked where the
   * runtime was bound. The service passes the reader of its own binding
   * (`../service.ts`), so the chat is told what every Flow model call is told.
   */
  bindDomainInstructions(read: () => string | undefined): this {
    this.domainInstructions = read;
    return this;
  }

  /**
   * A person's turn, read as an instruction and answered in the thread.
   *
   * The turn is stored before anything else is tried, so nothing that fails
   * afterwards can lose what the person wrote. The model then reads it with the
   * panel's vocabulary and the end of the thread and decides to run a
   * capability, ask one question, or reply; a model that cannot be used is
   * retried and then stood in for (`instructions/interpret.ts`). The decision is
   * written back as an automation turn. What runs a capability is the panel,
   * from the answer this returns, because the capability's handler is the
   * panel's own code.
   */
  async respondToPersonTurn(input: AutomationStudioConversationInstructionRequest): Promise<AutomationStudioConversationInstructionAnswer> {
    const turn = await this.appendTurn(input);
    const earlier = await this.earlierTurns(input, turn.turnId);
    const onScreen = await this.onScreenWithSubject(input);
    const waiting = await this.waitingAsks(input);
    const context = { projectId: input.projectId, capabilities: input.capabilities, flows: input.flows, onScreen, message: input.text, waitingAsks: waiting.asks, waitingAsksWithheld: waiting.withheld };
    // The exact words of a task with a saved Flow start it with no model call; anything else is read by the model (`instructions/known-task.ts`).
    const known = await automationStudioConversationKnownTaskReading({ message: input.text, context, knownTask: input.knownTask });
    const interpretation = "interpretation" in known ? known.interpretation : await interpretAutomationStudioConversationTurn({
      model: this.model,
      message: input.text,
      transcript: earlier.transcript,
      transcriptWithheld: earlier.withheld,
      context,
      domainInstructions: this.domainInstructions(),
      caller: input.caller ?? null,
      ...(input.limits ? { limits: input.limits } : {})
    });
    // What reading it cost stays off the answer the client sees; it travels to the run the turn starts (`fluxnodes/run-request.ts`).
    const { costUsd, pricedCalls, taskActs, taskProcessing, ...reading } = interpretation;
    const cost = { ...(costUsd === undefined ? {} : { interpretationCostUsd: costUsd, ...(pricedCalls === undefined ? {} : { interpretationCalls: pricedCalls }) }), ...(taskActs === undefined ? {} : { taskActs }), ...(taskProcessing === undefined ? {} : { taskProcessing }) };
    try {
      const written = await respondToAutomationStudioConversationTurn({ host: this, projectId: input.projectId, conversationId: input.conversationId, interpretation, flows: input.flows, pageUrl: onScreen.pageUrl ?? null, waitingAsks: waiting.asks });
      return { turn, response: { ...reading, ...written }, problem: null, ...cost };
    } catch (error) {
      // The person's turn is stored and the decision was made; only writing
      // the answer failed. Say so rather than failing the whole request, which
      // would read as the message itself being lost and invite a duplicate.
      return { turn, response: null, problem: `Your message was saved, but my answer could not be written into the thread: ${error instanceof Error ? error.message : String(error)}`, ...cost };
    }
  }

  /**
   * What is on screen, with the thread's own Flow standing in when none is
   * open. A chat about one automation -- opened from its row in the extension's
   * list -- is about that Flow, so "run it" there means it, not a question
   * back. A subject that cannot be read leaves what was sent as it was.
   */
  private async onScreenWithSubject(input: AutomationStudioConversationInstructionRequest): Promise<AutomationStudioConversationOnScreen> {
    if (input.onScreen.flowId) return input.onScreen;
    let thread: AutomationStudioConversationThread | null;
    try {
      thread = await this.withStore(input.projectId, (store) => store.getConversation({ conversationId: input.conversationId, limit: 1 }));
    } catch (error) {
      // Context, not the message: the turn is still read, without the subject.
      if (error instanceof Error) return input.onScreen;
      throw error;
    }
    const subject = thread?.conversation.subject;
    return subject?.kind === "flow" ? { ...input.onScreen, flowId: subject.id } : input.onScreen;
  }

  /**
   * The asks still waiting in the thread, oldest first, each with its id and
   * the words the person read, for the model's own context (A10b): with more
   * than one waiting, an answer must name the ask it settles, and the model
   * can name only what it was shown. The ids go to the model and nowhere
   * else (`instructions/waiting-ask.ts`). A thread whose asks cannot be read
   * says so (`withheld`), and the model is told: the message is still read,
   * and `ask.answer` still refuses an answer that names none of several.
   */
  private async waitingAsks(input: { projectId: string; conversationId: string }): Promise<{ asks: AutomationStudioConversationWaitingAsk[]; withheld: boolean }> {
    try {
      const turns = await this.withStore(input.projectId, (store) => store.turnsWithPendingAsks(input.conversationId));
      const asks = turns.flatMap((turn): AutomationStudioConversationWaitingAsk[] => {
        const ask = turn.ask;
        if (!ask || ask.status !== "pending") return [];
        const question = turn.text.trim();
        return [{
          askId: ask.askId,
          kind: ask.kind,
          question: question || null,
          options: ask.kind === "choice" ? (ask.options ?? []).map((option) => option.label) : [],
          about: ask.control?.name ?? null
        }];
      });
      return { asks, withheld: false };
    } catch (error) {
      // Context, not the message, as with the earlier thread below: the model is told it is missing.
      return { asks: [], withheld: error !== undefined };
    }
  }

  /** The thread before `turnId`, every turn of it, as the model reads it, or a note that it could not be read. */
  private async earlierTurns(input: { projectId: string; conversationId: string }, turnId: string): Promise<{ transcript: AutomationStudioConversationModelTurn[]; withheld: boolean }> {
    try {
      // The whole thread (2026-09-30): it was the last 20 turns.
      const turns = await this.withStore(input.projectId, (store) => automationStudioConversationWholeThread((page) => store.getConversation(page), input.conversationId));
      const transcript = automationStudioConversationModelTranscript(turns, turnId);
      return { transcript, withheld: false };
    } catch (error) {
      // The earlier thread is context, not the message. The model is told it
      // is missing (`withheld`), and the message is still read and answered.
      return { transcript: [], withheld: error !== undefined };
    }
  }

  /** Settles one ask. An ask is answered once; a second, different answer is refused. */
  answerAsk(input: AutomationStudioConversationAnswerRequest): Promise<AutomationStudioConversationAsk> {
    return this.settling(input.projectId, this.withStore(input.projectId, (store) =>
      store.answerAsk({
        mutationId: input.mutationId ?? answerMutationId(input),
        askId: input.askId,
        kind: input.kind,
        value: input.value ?? null,
        actorId: input.actorId ?? null
      })
    ));
  }

  /**
   * Closes an ask nobody answered in time, or hands back the answer that beat
   * the deadline. Expiry never refuses: the clock is not a person, and losing
   * the race to a real answer is the outcome that should win.
   */
  expireAsk(input: { projectId: string; askId: string }): Promise<AutomationStudioConversationAsk> {
    return this.settling(input.projectId, this.withStore(input.projectId, (store) => store.expireAsk({ mutationId: `conversation.expire:${input.askId}`, askId: input.askId })));
  }

  /** Tells the caller the moment an ask is settled in this process. Returns the way to stop listening. */
  onAskSettled(askId: string, listener: () => void): () => void {
    const listeners = this.askSettledListeners.get(askId) ?? new Set<() => void>();
    listeners.add(listener);
    this.askSettledListeners.set(askId, listeners);
    return () => {
      const current = this.askSettledListeners.get(askId);
      if (!current) return;
      current.delete(listener);
      if (!current.size) this.askSettledListeners.delete(askId);
    };
  }

  /**
   * The thread as a parking port: `open` posts the question as a turn, and
   * `awaitAnswer` holds the run in place until the person answers it, the ask
   * runs out of time, or the run is cancelled.
   */
  parkingPort(input: AutomationStudioConversationParkingRequest): AutomationStudioParkingPort {
    return automationStudioConversationParkingPort({
      host: this,
      projectId: input.projectId,
      subject: input.subject,
      ...(input.pollIntervalMs === undefined ? {} : { pollIntervalMs: input.pollIntervalMs })
    });
  }

  /** A writer bound to one subject, for the code that has something to say rather than a thread to manage. */
  writerFor(input: AutomationStudioConversationWriterRequest): AutomationStudioConversationWriter {
    return automationStudioConversationWriter({
      host: this,
      projectId: input.projectId,
      subject: input.subject,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.conversationId === undefined ? {} : { conversationId: input.conversationId })
    });
  }

  /** Wakes whoever is waiting on an ask once it is no longer pending, and answers with the ask either way. */
  private async settling(projectId: string, write: Promise<AutomationStudioConversationAsk>): Promise<AutomationStudioConversationAsk> {
    const ask = await write;
    this.signalled(projectId, ask);
    if (ask.status !== "pending") for (const listener of [...(this.askSettledListeners.get(ask.askId) ?? [])]) listener();
    return ask;
  }

  /**
   * Signals that `written`'s thread changed and hands it back. Called inside
   * `withStore` once the store's transaction has committed, so a reader that
   * reads the thread at once reads what was written. A failed write never
   * gets here and signals nothing.
   */
  private signalled<TWritten extends { conversationId: string }>(projectId: string, written: TWritten): TWritten {
    this.signals.signal({ kind: "project", projectId }, written.conversationId);
    return written;
  }

  private async withStore<TResult>(projectId: string, operation: (store: AutomationStudioProjectConversationStore) => Promise<TResult>): Promise<TResult> {
    if (!this.pool) throw new Error(STORAGE_UNAVAILABLE);
    const store = await AutomationStudioProjectConversationStore.open({ pool: this.pool, projectId });
    try {
      return await operation(store);
    } finally {
      await store.close();
    }
  }
}

/**
 * The mutation one answer runs under, derived from the answer itself rather
 * than from the ask alone. An exact resend -- a retried request, a double
 * click -- lands on the same mutation and replays the first write. A second
 * answer that says anything different lands on a new one, reaches the store,
 * and is refused there with the sentence a person can read, instead of a
 * mutation-digest mismatch nobody outside the storage layer can interpret.
 */
function answerMutationId(input: { askId: string; kind: AutomationStudioConversationAnswerKind; value?: string | undefined }): string {
  const digest = createHash("sha256").update(JSON.stringify([input.askId, input.kind, input.value ?? null])).digest("hex").slice(0, 32);
  return `conversation.answer:${digest}`;
}
