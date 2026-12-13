// Registers each embedded environment with the runtime and connects an in-process gateway session
// per environment (`domainId: environment.id`), handling views, actions, and recordings.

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
  type EnvironmentRecordingEvent,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { registerEnvironment } from "../framework/environments/index.ts";
import type { FluxIQ as FluxIQRuntime } from "../framework/index.ts";
import { executeLocalAction, type LocalExecuteCommand } from "./execute-action.ts";
import type { LocalEnvironmentBinding } from "./types.ts";

type ConnectedEnvironment = {
  environment: Environment;
  binding: LocalEnvironmentBinding;
  clientId: string;
  sessionId: string;
  activeRecordingId?: string | undefined;
  lastCaptured?: EnvironmentView | undefined;
  messageSeq: number;
  eventSeq: number;
};

/** Handle returned for all connected local environments, exposing refresh, record, and close. */
export type LocalEnvironmentConnections = {
  record(environmentId: string, event: EnvironmentRecordingEvent): Promise<void>;
  refresh(environmentId: string): Promise<void>;
  close(): Promise<void>;
};

/** Validates, registers, pairs, and pushes initial views for all `bindings`. */
export async function connectLocalEnvironments(
  runtime: FluxIQRuntime,
  bindings: readonly LocalEnvironmentBinding[]
): Promise<LocalEnvironmentConnections> {
  const normalized = validateBindings(bindings);
  const gateway = runtime.programs.clientGateway;
  const states = new Map<string, ConnectedEnvironment>();
  const inFlight = new Set<Promise<void>>();
  let closed = false;

  const close = async (): Promise<void> => {
    closed = true;
    for (const state of states.values()) {
      gateway.disconnect(state.sessionId, "local_close");
    }
    await Promise.allSettled([...inFlight]);
  };

  try {
    for (const { binding, environment, clientId } of normalized) {
      registerEnvironment(runtime, environment);
      const actionTypes = Object.keys(environment.actions).map((name) => `${environment.id}.${name}`);
      const state: ConnectedEnvironment = {
        environment,
        binding,
        clientId,
        sessionId: "",
        messageSeq: 0,
        eventSeq: 0
      };
      const session = gateway.connect({
        socket: {
          send: (raw) => {
            if (closed) return;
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
            if (message.type !== "server.execute_action") return;
            const task = handleAction(state, message.payload);
            inFlight.add(task);
            void task.finally(() => {
              inFlight.delete(task);
            });
          }
        }
      });
      state.sessionId = session.sessionId;
      states.set(environment.id, state);

      state.messageSeq += 1;
      await gateway.receive(session.sessionId, {
        id: `local.${environment.id}.${state.messageSeq}`,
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
        throw new Error(`Local environment "${environment.id}" did not produce a pairing challenge.`);
      }
      await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "local.owner" });
      await pushView(state);
    }
  } catch (error) {
    await close();
    throw error;
  }

  async function pushView(state: ConnectedEnvironment): Promise<void> {
    const captured = await state.binding.capture();
    state.lastCaptured = captured;
    const view = environmentViewWithoutSecrets(captured);
    const checked = checkEnvironmentView(state.environment, view);
    if (!checked.ok) {
      const detail = checked.issues.map((issue) => `${issue.code} ${issue.message}`).join("; ");
      throw new Error(`Invalid environment view for "${state.environment.id}": ${detail}`);
    }
    state.messageSeq += 1;
    await gateway.receive(state.sessionId, {
      id: `local.${state.environment.id}.${state.messageSeq}`,
      protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
      timestamp: Date.now(),
      type: "client.state_update",
      payload: {
        state: { view: view as unknown as JsonObject },
        metadata: { domainId: state.environment.id, inputId: `${state.environment.id}.view` }
      }
    });
  }

  async function handleAction(state: ConnectedEnvironment, command: LocalExecuteCommand): Promise<void> {
    await Promise.resolve();
    if (closed) return;
    const outcome = await executeLocalAction(state.environment, state.binding, command, state.lastCaptured);
    if (outcome.captured !== undefined) state.lastCaptured = outcome.captured;
    if (closed) return;
    state.messageSeq += 1;
    try {
      await gateway.receive(state.sessionId, {
        id: `local.${state.environment.id}.${state.messageSeq}`,
        protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
        timestamp: Date.now(),
        type: "client.action_result",
        payload: outcome.result
      });
    } catch (error) {
      if (closed) return;
      throw error;
    }
  }

  return {
    async refresh(environmentId: string): Promise<void> {
      const state = states.get(environmentId);
      if (!state) {
        throw new Error(`No environment "${environmentId}" is connected on this local FluxIQ instance.`);
      }
      await pushView(state);
    },
    async record(environmentId: string, event: EnvironmentRecordingEvent): Promise<void> {
      const state = states.get(environmentId);
      if (!state) {
        throw new Error(`No environment "${environmentId}" is connected on this local FluxIQ instance.`);
      }
      if (!Object.hasOwn(state.environment.recording, event.eventType)) {
        throw new Error(`${state.environment.id} declares no recording mapper for "${event.eventType}".`);
      }
      if (!state.activeRecordingId) {
        throw new Error(`No recording is active for environment "${environmentId}". Start one with startRecording() first.`);
      }
      const cleaned = withoutEnvironmentSecretValues(event);
      state.messageSeq += 1;
      state.eventSeq += 1;
      await gateway.receive(state.sessionId, {
        id: `local.${state.environment.id}.${state.messageSeq}`,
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

function validateBindings(
  bindings: readonly LocalEnvironmentBinding[]
): Array<{ binding: LocalEnvironmentBinding; environment: Environment; clientId: string }> {
  const seenEnvironments = new Set<string>();
  const seenClients = new Set<string>();
  const validated: Array<{ binding: LocalEnvironmentBinding; environment: Environment; clientId: string }> = [];
  for (const binding of bindings) {
    const environment = defineEnvironment(binding.environment);
    if (seenEnvironments.has(environment.id)) {
      throw new Error(`Duplicate environment "${environment.id}" in LocalFluxIQOptions.environments.`);
    }
    seenEnvironments.add(environment.id);
    const rawClientId = binding.clientId ?? `local.${environment.id}`;
    if (
      typeof rawClientId !== "string" ||
      rawClientId.trim() !== rawClientId ||
      rawClientId.length === 0 ||
      /[\u0000-\u001f\u007f]/u.test(rawClientId)
    ) {
      throw new Error(
        `Invalid clientId for environment "${environment.id}": must be a non-empty string with no leading or trailing spaces and no control characters.`
      );
    }
    if (seenClients.has(rawClientId)) {
      throw new Error(`Duplicate clientId "${rawClientId}" in LocalFluxIQOptions.environments.`);
    }
    seenClients.add(rawClientId);
    validated.push({ binding, environment, clientId: rawClientId });
  }
  return validated;
}
