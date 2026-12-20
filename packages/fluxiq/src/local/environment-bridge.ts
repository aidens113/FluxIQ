// Registers each embedded environment once with the runtime and manages dynamic in-process
// gateway client sessions (`domainId: environment.id`), handling views, actions, and recordings.

import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  type ClientGatewayServerMessage
} from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import {
  checkEnvironmentView,
  defineEnvironment,
  environmentViewWithoutSecrets,
  withoutEnvironmentSecretValues,
  type Environment,
  type EnvironmentPrepareHint,
  type EnvironmentRecordingEvent,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { registerEnvironment } from "../framework/environments/index.ts";
import type { FluxIQ as FluxIQRuntime } from "../framework/index.ts";
import { executeLocalAction, type LocalExecuteCommand } from "./execute-action.ts";
import type {
  LocalAttachedClient,
  LocalClientBinding,
  LocalEnvironmentBinding
} from "./types.ts";

type ConnectedClient = {
  environment: Environment;
  binding: Pick<LocalEnvironmentBinding, "capture" | "perform" | "prepare" | "onPrepareError" | "name" | "onRecording">;
  clientId: string;
  sessionId: string;
  detached: boolean;
  activeRecordingId?: string | undefined;
  lastCaptured?: EnvironmentView | undefined;
  messageSeq: number;
  eventSeq: number;
  inFlight: Set<Promise<void>>;
};

/** Handle returned for all connected local environments, exposing dynamic clients, refresh, record, and close. */
export type LocalEnvironmentConnections = {
  attachClient(binding: LocalClientBinding): Promise<LocalAttachedClient>;
  detachClient(clientIdOrSessionId: string): Promise<void>;
  listClients(): readonly LocalAttachedClient[];
  record(target: string, event: EnvironmentRecordingEvent): Promise<void>;
  refresh(target: string): Promise<void>;
  close(): Promise<void>;
};

export function isLocalEnvironmentBinding(
  entry: LocalEnvironmentBinding | Environment
): entry is LocalEnvironmentBinding {
  return (
    entry !== null &&
    typeof entry === "object" &&
    "environment" in entry &&
    typeof (entry as LocalEnvironmentBinding).capture === "function"
  );
}

/** Validates, registers environments once, pairs initial clients, and supports dynamic attach/detach. */
export async function connectLocalEnvironments(
  runtime: FluxIQRuntime,
  entries: readonly (LocalEnvironmentBinding | Environment)[]
): Promise<LocalEnvironmentConnections> {
  const { environments, initialClients } = normalizeInitialEntries(entries);
  const gateway = runtime.programs.clientGateway;
  const registeredEnvs = new Map<string, Environment>();
  const clientsById = new Map<string, ConnectedClient>();
  const clientsBySessionId = new Map<string, ConnectedClient>();
  const attachingClientIds = new Set<string>();
  let closed = false;

  const detachOne = async (state: ConnectedClient, reason: string): Promise<void> => {
    if (state.detached) return;
    state.detached = true;
    clientsById.delete(state.clientId);
    clientsBySessionId.delete(state.sessionId);
    if (state.activeRecordingId !== undefined) {
      state.activeRecordingId = undefined;
      state.binding.onRecording?.(undefined);
    }
    if (state.sessionId) {
      gateway.disconnect(state.sessionId, reason);
    }
    await Promise.allSettled([...state.inFlight]);
  };

  const close = async (): Promise<void> => {
    closed = true;
    const all = [...clientsById.values()];
    await Promise.allSettled(all.map((state) => detachOne(state, "local_close")));
  };

  async function pushView(state: ConnectedClient): Promise<void> {
    const captured = await state.binding.capture();
    if (closed || state.detached) return;
    state.lastCaptured = captured;
    const view = environmentViewWithoutSecrets(captured);
    const checked = checkEnvironmentView(state.environment, view);
    if (!checked.ok) {
      const detail = checked.issues.map((issue) => `${issue.code} ${issue.message}`).join("; ");
      throw new Error(`Invalid environment view for "${state.environment.id}": ${detail}`);
    }
    state.messageSeq += 1;
    await gateway.receive(state.sessionId, {
      id: `local.${state.clientId}.${state.messageSeq}`,
      protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
      timestamp: Date.now(),
      type: "client.state_update",
      payload: {
        state: { view: view as unknown as JsonObject },
        metadata: { domainId: state.environment.id, inputId: `${state.environment.id}.view` }
      }
    });
  }

  async function handleAction(state: ConnectedClient, command: LocalExecuteCommand): Promise<void> {
    await Promise.resolve();
    if (closed || state.detached) return;
    const outcome = await executeLocalAction(state.environment, state.binding, command, state.lastCaptured);
    if (outcome.captured !== undefined) state.lastCaptured = outcome.captured;
    if (closed || state.detached) return;
    state.messageSeq += 1;
    try {
      await gateway.receive(state.sessionId, {
        id: `local.${state.clientId}.${state.messageSeq}`,
        protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
        timestamp: Date.now(),
        type: "client.action_result",
        payload: outcome.result
      });
    } catch (error) {
      if (closed || state.detached) return;
      throw error;
    }
  }

  async function attachClient(binding: LocalClientBinding): Promise<LocalAttachedClient> {
    if (closed) {
      throw new Error("Local FluxIQ instance is closed.");
    }
    const environment = registeredEnvs.get(binding.environmentId);
    if (!environment) {
      throw new Error(`Environment "${binding.environmentId}" is not registered on this local FluxIQ instance.`);
    }
    const clientId = validateClientId(binding.clientId, environment.id);
    if (typeof binding.capture !== "function" || typeof binding.perform !== "function") {
      throw new Error(`Client "${clientId}" must provide capture() and perform() functions.`);
    }
    if (clientsById.has(clientId) || attachingClientIds.has(clientId)) {
      throw new Error(`Duplicate clientId "${clientId}" on local FluxIQ instance.`);
    }
    attachingClientIds.add(clientId);

    const actionTypes = Object.keys(environment.actions).map((name) => `${environment.id}.${name}`);
    const state: ConnectedClient = {
      environment,
      binding,
      clientId,
      sessionId: "",
      detached: false,
      messageSeq: 0,
      eventSeq: 0,
      inFlight: new Set()
    };

    try {
      const session = gateway.connect({
        socket: {
          send: (raw) => {
            if (closed || state.detached) return;
            const message = JSON.parse(raw) as ClientGatewayServerMessage;
            if (message.type === "server.start_recording") {
              state.activeRecordingId = message.payload.recordingId;
              binding.onRecording?.({ recordingId: message.payload.recordingId });
              return;
            }
            if (message.type === "server.stop_recording") {
              if (message.payload.recordingId === undefined || state.activeRecordingId === message.payload.recordingId) {
                state.activeRecordingId = undefined;
                binding.onRecording?.(undefined);
              }
              return;
            }
            if (message.type === "server.prepare_hint") {
              dispatchPrepareHint(state, () => closed, message.payload);
              return;
            }
            if (message.type !== "server.execute_action") return;
            const task = handleAction(state, message.payload);
            state.inFlight.add(task);
            void task.finally(() => {
              state.inFlight.delete(task);
            });
          }
        }
      });
      state.sessionId = session.sessionId;
      clientsById.set(clientId, state);
      clientsBySessionId.set(session.sessionId, state);

      state.messageSeq += 1;
      await gateway.receive(session.sessionId, {
        id: `local.${clientId}.${state.messageSeq}`,
        protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
        timestamp: Date.now(),
        type: "client.hello",
        payload: {
          clientId,
          clientType: "custom",
          name: binding.name ?? environment.title,
          capabilities: [
            {
              id: `${environment.id}.actions`,
              label: environment.title,
              kind: "action",
              actionTypes
            }
          ],
          metadata: { domainId: environment.id }
        }
      });

      const pairing = gateway.snapshot().pairings.find(
        (candidate) => candidate.requestedBySessionId === session.sessionId && !candidate.consumedAt
      );
      if (!pairing) {
        throw new Error(`Local client "${clientId}" for "${environment.id}" did not produce a pairing challenge.`);
      }
      await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "local.owner" });
      await pushView(state);
      return { environmentId: environment.id, clientId, sessionId: session.sessionId };
    } catch (error) {
      await detachOne(state, "local_attach_failed");
      throw error;
    } finally {
      attachingClientIds.delete(clientId);
    }
  }

  function resolveClient(target: string): ConnectedClient {
    const byId = clientsById.get(target);
    if (byId) return byId;
    const bySession = clientsBySessionId.get(target);
    if (bySession) return bySession;
    const byEnv = [...clientsById.values()].filter((candidate) => candidate.environment.id === target);
    if (byEnv.length === 1) return byEnv[0]!;
    if (byEnv.length > 1) {
      throw new Error(
        `Multiple clients (${byEnv.length}) are attached to environment "${target}". Pass a specific clientId or sessionId.`
      );
    }
    throw new Error(`No environment or client "${target}" is connected on this local FluxIQ instance.`);
  }

  try {
    for (const environment of environments) {
      registerEnvironment(runtime, environment);
      registeredEnvs.set(environment.id, environment);
    }
    for (const initial of initialClients) {
      await attachClient(initial);
    }
  } catch (error) {
    await close();
    throw error;
  }

  return {
    attachClient,
    async detachClient(clientIdOrSessionId: string): Promise<void> {
      const state = clientsById.get(clientIdOrSessionId) ?? clientsBySessionId.get(clientIdOrSessionId);
      if (!state) return;
      await detachOne(state, "local_detach");
    },
    listClients(): readonly LocalAttachedClient[] {
      return [...clientsById.values()].map((state) => ({
        environmentId: state.environment.id,
        clientId: state.clientId,
        sessionId: state.sessionId
      }));
    },
    async refresh(target: string): Promise<void> {
      const state = resolveClient(target);
      await pushView(state);
    },
    async record(target: string, event: EnvironmentRecordingEvent): Promise<void> {
      const state = resolveClient(target);
      if (!Object.hasOwn(state.environment.recording, event.eventType)) {
        throw new Error(`${state.environment.id} declares no recording mapper for "${event.eventType}".`);
      }
      if (!state.activeRecordingId) {
        throw new Error(`No recording is active for "${target}". Start one with startRecording() first.`);
      }
      const cleaned = withoutEnvironmentSecretValues(event);
      state.messageSeq += 1;
      state.eventSeq += 1;
      await gateway.receive(state.sessionId, {
        id: `local.${state.clientId}.${state.messageSeq}`,
        protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
        timestamp: Date.now(),
        type: "client.recording_event",
        payload: {
          ...cleaned,
          domainId: state.environment.id,
          recordingId: state.activeRecordingId,
          eventId: `${state.clientId}.${Date.now().toString(36)}.${state.eventSeq}`
        }
      });
    },
    close
  };
}

function validateClientId(rawClientId: string, environmentId: string): string {
  if (
    typeof rawClientId !== "string" ||
    rawClientId.trim() !== rawClientId ||
    rawClientId.length === 0 ||
    /[\u0000-\u001f\u007f]/u.test(rawClientId)
  ) {
    throw new Error(
      `Invalid clientId for environment "${environmentId}": must be a non-empty string with no leading or trailing spaces and no control characters.`
    );
  }
  return rawClientId;
}

function normalizeInitialEntries(entries: readonly (LocalEnvironmentBinding | Environment)[]): {
  environments: Environment[];
  initialClients: LocalClientBinding[];
} {
  const environmentsById = new Map<string, Environment>();
  const seenClients = new Set<string>();
  const initialClients: LocalClientBinding[] = [];

  for (const entry of entries) {
    if (isLocalEnvironmentBinding(entry)) {
      const environment = defineEnvironment(entry.environment);
      if (!environmentsById.has(environment.id)) {
        environmentsById.set(environment.id, environment);
      }
      const clientId = validateClientId(entry.clientId ?? `local.${environment.id}`, environment.id);
      if (seenClients.has(clientId)) {
        throw new Error(`Duplicate clientId "${clientId}" in LocalFluxIQOptions.environments.`);
      }
      seenClients.add(clientId);
      initialClients.push({
        environmentId: environment.id,
        clientId,
        ...(entry.name !== undefined ? { name: entry.name } : {}),
        capture: entry.capture,
        perform: entry.perform,
        ...(entry.prepare !== undefined ? { prepare: entry.prepare } : {}),
        ...(entry.onPrepareError !== undefined ? { onPrepareError: entry.onPrepareError } : {}),
        ...(entry.onRecording !== undefined ? { onRecording: entry.onRecording } : {})
      });
    } else {
      const environment = defineEnvironment(entry);
      if (environmentsById.has(environment.id)) {
        throw new Error(`Duplicate environment "${environment.id}" in LocalFluxIQOptions.environments.`);
      }
      environmentsById.set(environment.id, environment);
    }
  }
  return { environments: [...environmentsById.values()], initialClients };
}

function dispatchPrepareHint(
  state: ConnectedClient,
  isClosed: () => boolean,
  hint: EnvironmentPrepareHint
): void {
  const prepare = state.binding.prepare;
  if (!prepare) return;
  const reportError = (error: unknown): void => {
    const observer = state.binding.onPrepareError;
    if (!observer) return;
    try {
      observer(error, hint);
    } catch {
      /* best-effort: advisory prepare error observer must never disrupt action execution */
    }
  };
  void Promise.resolve()
    .then(() => {
      if (isClosed() || state.detached) return;
      return prepare(hint);
    })
    .catch((error: unknown) => {
      reportError(error);
    });
}
