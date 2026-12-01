import type { ClientGatewayClientHello, ClientGatewayReportedActionResult } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FluxIQClientGatewayConnection } from "../connection/index.ts";
import { ClientGatewayOutbox, clientGatewayMemoryOutboxStore } from "../outbox/index.ts";
import type { EnvironmentActionOutcome } from "./action-outcome.ts";
import { environmentClientCredentialToken } from "./credential-token.ts";
import { EnvironmentClientError } from "./error.ts";
import { ENVIRONMENT_CLIENT_LOCAL_ENGINE_URL } from "./local-engine-url.ts";
import { environmentParseCommand } from "./parse-command.ts";
import type { EnvironmentClient, EnvironmentClientOptions } from "./types.ts";
import { environmentClientViewIssues } from "./view-check.ts";
import { environmentViewUpdate } from "./view-update.ts";

function describeIssues(issues: readonly { code: string; message: string }[]): string {
  return issues.map((issue) => `${issue.code} ${issue.message}`).join("; ");
}

type Report = Pick<ClientGatewayReportedActionResult, "status" | "message" | "error">;

/**
 * A client for one environment, on a reconnecting client-gateway connection.
 * It says hello and pairs, sends the environment's view on every connect and
 * whenever `refresh` is called, answers each `server.execute_action` by
 * calling `perform` and returning the settled view or data, and reports a
 * person's own acts through `record`. Every view is checked against the
 * definition before it leaves; one that fails is refused, never sent.
 */
export function createEnvironmentClient(environment: Environment, options: EnvironmentClientOptions): EnvironmentClient {
  const initialToken = environmentClientCredentialToken(options.connection);
  const url = options.connection.url ?? ENVIRONMENT_CLIENT_LOCAL_ENGINE_URL;
  const actionTypes = Object.keys(environment.actions).map((name) => `${environment.id}.${name}`);
  const outbox = new ClientGatewayOutbox(clientGatewayMemoryOutboxStore(), {});
  const answered = new Map<string, ClientGatewayReportedActionResult>();
  let storedToken: string | undefined = initialToken;
  let stopListening: (() => void) | undefined;
  let eventCount = 0;
  let wanted = true;

  const hello = (): Omit<ClientGatewayClientHello, "token" | "enrolmentTicket"> => ({
    ...(options.clientId === undefined ? {} : { clientId: options.clientId }),
    clientType: "custom",
    name: options.name ?? environment.title,
    capabilities: [{ id: `${environment.id}.actions`, label: environment.title, kind: "action", actionTypes }],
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
    clientId: () => options.clientId,
    emitStatus: () => undefined,
    reportError: (message) => options.onError?.(message),
    clearError: () => undefined,
    handlers: {
      onPairingRequired: (referenceCode, reason) => options.onPairing?.(referenceCode, reason),
      onSessionReady: () => {
        void (async () => {
          connection.markSessionReady();
          try {
            await connection.flushQueue();
            await sendView();
          } catch (error) {
            options.onError?.(error instanceof Error ? error.message : "The environment could not be sent.");
          }
        })();
      }
    }
  });

  async function checkedView(): Promise<EnvironmentView> {
    const view = await options.capture();
    const issues = environmentClientViewIssues(environment, view);
    if (issues.length > 0) throw new EnvironmentClientError("environment_client.view_refused", describeIssues(issues));
    return view;
  }

  async function sendView(): Promise<void> {
    await connection.send("client.state_update", environmentViewUpdate(environment, await checkedView()));
  }

  async function answer(commandId: string, result: Omit<ClientGatewayReportedActionResult, "commandId">): Promise<void> {
    const full: ClientGatewayReportedActionResult = { commandId, ...result };
    answered.set(commandId, full);
    await connection.send("client.action_result", full);
  }

  async function run(commandId: string, actionType: string, parameters: JsonObject | undefined): Promise<void> {
    const startedAt = Date.now();
    const refuse = (error: string, message: string): Promise<void> => answer(commandId, { status: "failed", startedAt, completedAt: Date.now(), error, message });
    const previous = answered.get(commandId);
    if (previous !== undefined) {
      await connection.send("client.action_result", previous);
      return;
    }
    const command = environmentParseCommand(environment, actionType, parameters);
    if (!command.ok) return refuse(command.error, command.message);
    const { name, action, refs, params } = command;
    let outcome: EnvironmentActionOutcome;
    try {
      outcome = await options.perform(name, refs, params);
    } catch (error) {
      return refuse("environment_client.perform_failed", error instanceof Error ? error.message : "The action failed.");
    }
    const payload: JsonObject = {};
    if (outcome.data !== undefined) payload.data = outcome.data;
    let report: Report = { status: outcome.status ?? "succeeded", ...(outcome.message === undefined ? {} : { message: outcome.message }), ...(outcome.error === undefined ? {} : { error: outcome.error }) };
    if (action.returns !== "data" || outcome.view !== undefined) {
      try {
        const view = outcome.view ?? (await options.capture());
        const issues = environmentClientViewIssues(environment, view);
        // The act already ran: without a good view its effect is unknown to Core.
        if (issues.length > 0) report = { status: "unknown", message: describeIssues(issues), error: "environment_client.view_refused" };
        else payload.view = view as unknown as JsonObject;
      } catch (error) {
        report = { status: "unknown", message: error instanceof Error ? error.message : "The view could not be captured.", error: "environment_client.capture_failed" };
      }
    }
    await answer(commandId, { ...report, startedAt, completedAt: Date.now(), payload });
  }

  connection.on("execute_action", ({ message }) => {
    const { commandId, actionType, parameters } = message.payload;
    // The host hears a failed send through onError; the connection's handler has no use for the promise.
    void run(commandId, actionType, parameters).catch((error: unknown) => {
      options.onError?.(error instanceof Error ? error.message : "The action's result could not be sent.");
    });
  });

  return {
    async start() {
      wanted = true;
      if (options.record && stopListening === undefined) {
        const stop = options.record(async (event) => {
          if (!Object.hasOwn(environment.recording, event.eventType)) {
            throw new EnvironmentClientError("environment_client.recording_unmapped", `${environment.id} declares no recording mapper for "${event.eventType}".`);
          }
          eventCount += 1;
          await connection.send("client.recording_event", { ...event, domainId: environment.id, eventId: `${options.clientId ?? environment.id}.${Date.now().toString(36)}.${eventCount}` });
        });
        stopListening = stop ?? (() => undefined);
      }
      await connection.connect();
    },
    async stop() {
      wanted = false;
      stopListening?.();
      stopListening = undefined;
      connection.stopReconnecting();
      connection.closeClient();
      connection.markDisconnected();
    },
    refresh: sendView,
    state: () => connection.state()
  };
}
