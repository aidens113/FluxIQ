import { CLIENT_GATEWAY_RECONCILE_ANSWER_METADATA_KEY, type ClientGatewayActionResult, type ClientGatewayClientHello, type ClientGatewayReconcileAnswer } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import { environmentViewWithoutSecrets, requireEnvironment, withoutEnvironmentSecretValues, type Environment, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FluxIQClientGatewayConnection } from "../connection/index.ts";
import { ClientGatewayOutbox, clientGatewayMemoryOutboxStore } from "../outbox/index.ts";
import { clientGatewayMayActUnrecorded, clientGatewayReadDeclaration, type ClientGatewayReconcileQuestion } from "../reconcile/index.ts";
import { clientGatewayMemoryArea } from "../storage-area/index.ts";
import type { EnvironmentActionOutcome } from "./action-outcome.ts";
import { EnvironmentCommandMemory, environmentLastingMissingResult, environmentRecordNotKeptResult, environmentRefusedResult } from "./command/index.ts";
import { environmentClientId } from "./client-id.ts";
import { environmentClientCredentialToken } from "./credential-token.ts";
import { EnvironmentClientError } from "./error.ts";
import { environmentParseCommand } from "./parse-command.ts";
import { EnvironmentRecordingState } from "./recording/index.ts";
import { environmentClientHeldValues, environmentSecretInputs, screenEnvironmentClientResult } from "./result-text/index.ts";
import { environmentClientServerUrl } from "./server-url.ts";
import type { EnvironmentClient, EnvironmentClientOptions } from "./types.ts";
import { environmentClientViewIssues } from "./view-check.ts";
import { environmentViewUpdate } from "./view-update.ts";

function describeIssues(issues: readonly { code: string; message: string }[]): string {
  return issues.map((issue) => `${issue.code} ${issue.message}`).join("; ");
}

type Report = Pick<ClientGatewayActionResult, "status" | "message" | "error" | "failure">;

/** The failure record of an act its host says did nothing: it may be tried again. */
const HOST_DID_NOTHING: NonNullable<ClientGatewayActionResult["failure"]> = Object.freeze({ category: "action_failed", code: "environment_client.nothing_done", retryable: true, stage: "execution", effect: "unacted" });

/** A command as it arrived, with the session it came on: `lasting` is what the wire carried, which a command that breaks the contract lacks. */
type Command = { commandId: string; actionType: string; parameters: JsonObject | undefined; lasting: boolean | undefined; sessionId: string | undefined };

/**
 * A client for one environment, on a reconnecting client-gateway connection.
 * It says hello and pairs, sends the environment's view on every connect and
 * whenever `refresh` is called, answers each `server.execute_action` by
 * calling `perform` and returning the settled view or data, and reports a
 * person's own acts through `record`, into the recording going now
 * (`./recording/`: started and stopped by this client on its own session, or
 * by Core, and heard either way). Every view is checked against the
 * definition before it leaves; one that fails is refused, never sent. Nothing
 * leaves with a secret value in it: every view, action result and recorded act
 * has the values of attributes a node marks secret dropped, names kept. A
 * result's own words (its message, its error) are screened too, for the secret
 * values of the screens this client captured and of the act itself
 * (`./result-text/`), so text a host's `perform` wrote cannot carry one out.
 * What an act captured is sent as it was captured, whatever it repeats.
 *
 * It takes part in Core's command reconciliation as every client does
 * (`./command/memory.ts`): a command id is carried out at most once, on this
 * connection or after any reconnect, and one that comes again is answered from
 * what was kept; Core asking what became of a command is answered the same
 * way, never by acting; a command left without an answer (the client stopped,
 * or the answer could not be sent) is never made again by this client, and is
 * reported as unknown whether its act can last or not, for Core to settle by
 * looking; whether it can is what Core sent with the command (`lasting`) and
 * this client recorded, and a command that does not say is refused, never
 * carried out; and
 * what is kept of a command is forgotten when Core retires it
 * (`server.retire_commands`) or, as a later session becomes ready, declares it
 * will never ask about it (`server.outstanding_commands`, applied only for the
 * session its message came on), and not before; each retirement and
 * declaration applied is acknowledged (`client.commands_forgotten`). It
 * records each session it holds in its storage and tags each command with the
 * session it came on, so it tells Core a command never reached it only for
 * one sent on a session its storage recorded. An act that can last is carried
 * out only once its record is kept; when it cannot be, the command is answered
 * as a retryable failure that did nothing.
 */
export function createEnvironmentClient(given: Environment, options: EnvironmentClientOptions): EnvironmentClient {
  const environment = requireEnvironment(given, "createEnvironmentClient");
  const clientId = environmentClientId(options.clientId);
  const initialToken = environmentClientCredentialToken(options.connection);
  const url = environmentClientServerUrl(options.connection, { allowUnencryptedConnection: options.allowUnencryptedConnection });
  const actionTypes = Object.keys(environment.actions).map((name) => `${environment.id}.${name}`);
  const outbox = new ClientGatewayOutbox(clientGatewayMemoryOutboxStore(), {});
  let storedToken: string | undefined = initialToken;
  let stopListening: (() => void) | undefined;
  let eventCount = 0;
  let wanted = true;
  /** The newest screen captured, as captured: its secret and unshown values are what a result's words are screened against. */
  let lastCaptured: EnvironmentView | undefined;
  /** The session this client holds, and whether the connection was marked connected on it: leaving `connected` then ends it. */
  let heldSession: string | undefined;
  let heldConnected = false;

  const hello = (): Omit<ClientGatewayClientHello, "token" | "enrolmentTicket"> => ({
    clientId,
    clientType: "custom",
    name: options.name ?? environment.title,
    capabilities: [{ id: `${environment.id}.actions`, label: environment.title, kind: "action", actionTypes, metadata: { [CLIENT_GATEWAY_RECONCILE_ANSWER_METADATA_KEY]: true } }],
    metadata: { domainId: environment.id }
  });

  const connection: FluxIQClientGatewayConnection = new FluxIQClientGatewayConnection({
    url: () => url,
    hello,
    tokenStorage: options.tokenStorage ?? {
      read: () => storedToken,
      write: (token) => { storedToken = token; }
    },
    ...(options.WebSocketImpl === undefined ? {} : { WebSocketImpl: options.WebSocketImpl }),
    autoReconnect: () => wanted && (options.autoReconnect ?? true),
    outbox,
    context: () => ({ projectId: null, recordingId: null }),
    clientId: () => clientId,
    // A connection that leaves `connected` no longer holds its session: a socket that comes back holds a new one.
    emitStatus: () => {
      if (heldConnected && connection.state() !== "connected") endHeldSession();
    },
    reportError: (message) => options.onError?.(message),
    clearError: () => undefined,
    handlers: {
      onServerMessage: (message) => {
        // A message names the session it came on, which this client holds: it may come before the session-ready handler runs.
        if (typeof message.sessionId === "string") holdSession(message.sessionId);
        recordings.hear(message);
        if (message.type === "server.outstanding_commands") {
          const declaration = clientGatewayReadDeclaration(message.payload);
          // A declaration it cannot read is not applied: nothing is forgotten that Core may still ask about.
          // A declaration is for the session its message came on (the envelope's, else the one held); naming any other, it is ignored whole.
          if (declaration === undefined || declaration.sessionId !== (message.sessionId ?? heldSession)) return;
          void memory.declared(declaration).catch((error: unknown) => reportError(error, "Earlier actions could not be forgotten."));
          return;
        }
        if (message.type === "server.retire_commands") {
          const ids = Array.isArray(message.payload?.commandIds) ? message.payload.commandIds.filter((id): id is string => typeof id === "string") : [];
          void memory.retire(ids).catch((error: unknown) => reportError(error, "Settled actions could not be forgotten."));
          return;
        }
        if (message.type !== "server.reconcile_command") return;
        const { commandId, ...question } = message.payload;
        void answerReconcile(commandId, question).catch((error: unknown) => reportError(error, "The answer about an earlier action could not be sent."));
      },
      onPairingRequired: (referenceCode, reason) => options.onPairing?.(referenceCode, reason),
      onSessionReady: (message) => {
        holdSession(message.payload.sessionId);
        void (async () => {
          connection.markSessionReady();
          heldConnected = true;
          try {
            await connection.flushQueue();
            // A command a stopped client left without an answer is reported now, as unknown, never made again.
            await memory.reportLeftovers();
          } catch (error) {
            reportError(error, "What happened to earlier actions could not be sent.");
          }
          try {
            // A recording start or stop still waiting for Core's word is asked again on this session.
            await recordings.sessionReady();
          } catch (error) {
            reportError(error, "A recording's start or stop could not be sent.");
          }
          try {
            await sendView();
          } catch (error) {
            reportError(error, "The environment could not be sent.");
          }
        })();
      }
    }
  });

  const recordings = new EnvironmentRecordingState({
    start: async (request) => { await connection.send("client.start_recording", request); },
    stop: async (request) => { await connection.send("client.stop_recording", request); }
  }, (recording) => options.onRecording?.(recording), environment.id);

  const memory = new EnvironmentCommandMemory({
    area: options.storage ?? clientGatewayMemoryArea(),
    keyPrefix: `fluxiq.environment.${clientId}.`,
    queuedResult: async (commandId) => await connection.queuedActionResult(commandId),
    send: async (result) => await connection.send("client.action_result", result),
    // After everything queued before it: a result still in the queue reaches Core before the acknowledgement that lets Core forget its command.
    acknowledge: async (ack) => await connection.sendAfterQueued("client.commands_forgotten", ack)
  });

  /** The session the connection now holds is recorded; one held before it has ended. */
  function holdSession(sessionId: string): void {
    if (heldSession !== sessionId) {
      endHeldSession();
      heldSession = sessionId;
    }
    void memory.sessionReady(sessionId).catch((error: unknown) => reportError(error, "The session could not be recorded."));
  }

  function endHeldSession(): void {
    if (heldSession !== undefined) memory.sessionEnded(heldSession);
    heldSession = undefined;
    heldConnected = false;
  }

  function reportError(error: unknown, fallback: string): void {
    options.onError?.(error instanceof Error ? error.message : fallback);
  }

  async function checkedView(): Promise<EnvironmentView> {
    const captured = await options.capture();
    lastCaptured = captured;
    const view = environmentViewWithoutSecrets(captured);
    const issues = environmentClientViewIssues(environment, view);
    if (issues.length > 0) throw new EnvironmentClientError("environment_client.view_refused", describeIssues(issues));
    return view;
  }

  async function sendView(): Promise<void> {
    await connection.send("client.state_update", environmentViewUpdate(environment, await checkedView()));
  }

  /** What a new command comes to: refused, or carried out by `perform` and answered with the settled view or data. */
  async function resultOf(commandId: string, actionType: string, parameters: JsonObject | undefined): Promise<ClientGatewayActionResult> {
    const startedAt = Date.now();
    const command = environmentParseCommand(environment, actionType, parameters);
    if (!command.ok) return environmentRefusedResult(commandId, startedAt, command.error, command.message);
    const { name, action, refs, params } = command;
    let outcome: EnvironmentActionOutcome;
    try {
      outcome = await options.perform(name, refs, params);
    } catch (error) {
      // It was being carried out: what it did before it failed is not known, so no record says it did nothing.
      return { commandId, status: "failed", startedAt, completedAt: Date.now(), error: "environment_client.perform_failed", message: error instanceof Error ? error.message : "The action failed." };
    }
    const payload: JsonObject = {};
    if (outcome.data !== undefined) payload.data = withoutEnvironmentSecretValues(outcome.data);
    if (outcome.facts !== undefined) payload.facts = withoutEnvironmentSecretValues(outcome.facts) as JsonObject;
    let report: Report = { status: outcome.status ?? "succeeded", ...(outcome.message === undefined ? {} : { message: outcome.message }), ...(outcome.error === undefined ? {} : { error: outcome.error }), ...(outcome.status === "failed" && outcome.acted === false ? { failure: HOST_DID_NOTHING } : {}) };
    if (action.returns !== "data" || outcome.view !== undefined) {
      try {
        const captured = outcome.view ?? (await options.capture());
        lastCaptured = captured;
        const view = environmentViewWithoutSecrets(captured);
        const issues = environmentClientViewIssues(environment, view);
        // The act already ran: without a good view its effect is unknown to Core.
        if (issues.length > 0) report = { status: "unknown", message: describeIssues(issues), error: "environment_client.view_refused" };
        else payload.view = view as unknown as JsonObject;
      } catch (error) {
        report = { status: "unknown", message: error instanceof Error ? error.message : "The view could not be captured.", error: "environment_client.capture_failed" };
      }
    }
    return { commandId, ...report, startedAt, completedAt: Date.now(), payload };
  }

  async function run(command: Command): Promise<void> {
    const { commandId } = command;
    // A command id this client already had is answered from what it kept and never carried out again.
    if (await memory.answered(commandId)) return;
    try {
      const result = await resultFor(command);
      // A send that fails leaves the record, so a repeat of this id, or the next session, reports it as unknown.
      await connection.send("client.action_result", result);
      try {
        await memory.settled(result);
      } catch (error) {
        reportError(error, "The record of an answered action could not be cleared.");
      }
    } finally {
      memory.release(commandId);
    }
  }

  /** What a command this client never had is answered with: refused unrecorded, or recorded and carried out. */
  async function resultFor(command: Command): Promise<ClientGatewayActionResult> {
    if (typeof command.lasting !== "boolean") return environmentLastingMissingResult(command.commandId, Date.now());
    if (!(await beganRecorded({ ...command, lasting: command.lasting }))) return environmentRecordNotKeptResult(command.commandId, Date.now());
    return await carriedOut(command.commandId, command.actionType, command.parameters);
  }

  /**
   * Records the command before it is carried out. `false` when its record
   * could not be kept and its act can last: it is then not carried out, so a
   * lost answer can never later read as never received. An act that cannot
   * last still runs. The host hears every failure.
   */
  async function beganRecorded(command: Command & { lasting: boolean }): Promise<boolean> {
    try {
      await memory.begin(command);
      return true;
    } catch (error) {
      reportError(error, "The record of an action in flight could not be kept.");
      return clientGatewayMayActUnrecorded(error);
    }
  }

  /** Carries the command out and screens its result's words for the secrets of the screen the act was aimed at, the one it left and the act itself, before anything else sees it. */
  async function carriedOut(commandId: string, actionType: string, parameters: JsonObject | undefined): Promise<ClientGatewayActionResult> {
    const before = lastCaptured;
    const asked = environmentParseCommand(environment, actionType, parameters);
    const given = asked.ok ? environmentSecretInputs(before, asked.refs, asked.params) : [];
    const answered = await resultOf(commandId, actionType, parameters);
    return screenEnvironmentClientResult(answered, environmentClientHeldValues([before, lastCaptured], given));
  }

  async function answerReconcile(commandId: string, question: ClientGatewayReconcileQuestion): Promise<void> {
    let answer: ClientGatewayReconcileAnswer;
    try {
      answer = await memory.reconcile(commandId, question);
    } catch (error) {
      reportError(error, "What was kept about an earlier action could not be read.");
      // A client that cannot read what it kept cannot say; `unknown` never lets Core make the act again.
      answer = { commandId, state: "unknown" };
    }
    await connection.send("client.reconcile_result", answer);
  }

  connection.on("execute_action", ({ message }) => {
    const { commandId, actionType, parameters, lasting } = message.payload;
    // A command came on the session it names, or else on the one this client holds.
    const sessionId = message.sessionId ?? heldSession;
    // The host hears a failed send through onError; the connection's handler has no use for the promise.
    void run({ commandId, actionType, parameters, lasting, sessionId }).catch((error: unknown) => reportError(error, "The action's result could not be sent."));
  });

  return {
    async start() {
      wanted = true;
      if (options.record && stopListening === undefined) {
        const stop = options.record(async (event) => {
          if (!Object.hasOwn(environment.recording, event.eventType)) {
            throw new EnvironmentClientError("environment_client.recording_unmapped", `${environment.id} declares no recording mapper for "${event.eventType}".`);
          }
          // An act is recorded only into a recording that is going: none leaves without one.
          const recording = recordings.active();
          if (recording === undefined) throw new EnvironmentClientError("environment_client.not_recording", "No recording is going, so the person's act was not recorded. Start one with startRecording first.");
          eventCount += 1;
          await connection.send("client.recording_event", { ...withoutEnvironmentSecretValues(event), domainId: environment.id, recordingId: recording.recordingId, eventId: `${clientId}.${Date.now().toString(36)}.${eventCount}` });
        });
        stopListening = stop ?? (() => undefined);
      }
      await connection.connect();
    },
    async stop() {
      wanted = false;
      stopListening?.();
      stopListening = undefined;
      recordings.clientStopped();
      connection.stopReconnecting();
      connection.closeClient();
      connection.markDisconnected();
    },
    refresh: sendView,
    state: () => connection.state(),
    startRecording: async (description) => await recordings.start(description),
    stopRecording: async () => await recordings.stop(),
    recording: () => recordings.active()
  };
}
