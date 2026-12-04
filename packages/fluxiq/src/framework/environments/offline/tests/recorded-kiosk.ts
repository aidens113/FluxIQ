// A kiosk exploration recorded as a live one is (Core's gateway, its trace tap and what Core held
// for the session when the trace claimed it), and a saved Flow's steps run on that recording as the
// offline engine runs them (the environment's own acts over the state engine). No Flow, no model.

import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, ClientGatewayTraceStateEngine, clientGatewayTraceStateRecordedCalls, clientGatewayTraceStateRecording, ClientGatewayTraceStateShown, ClientGatewayTraceStateWalker, readClientGatewayTraceOperation, type ClientGatewayActionResult, type ClientGatewayTraceOperation, type ClientGatewayTraceStateDomain, type ClientGatewayTraceStateSight, type ClientGatewayTraceStateEngineReport } from "../../../../client-gateway/index.ts";
import { clientMessage, openTrace, pairClient, traceScope, type OpenTrace } from "../../../../client-gateway/tests/trace-tap-support.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord, environmentNodeRules, environmentViewNodes } from "../../../../runtime/environment-nodes/index.ts";
import type { FluxIQRuntimeCommand, FluxIQRuntimeCommandResult, FluxIQRuntimeExecutionContext } from "../../../../runtime/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { environmentOfflineEngineActs, environmentTraceStateDomain, type EnvironmentWithTrace } from "../index.ts";

const names = environmentNames(kioskEnvironment);
export const kioskRules = environmentNodeRules(kioskEnvironment);

/** One recorded act: what the model sent, how the client answered, and the views it then sent of itself. */
export type RecordedKioskAct = { action: string; params: JsonObject; answer: Pick<ClientGatewayActionResult, "status"> & { view?: EnvironmentView; data?: JsonObject | JsonObject[]; error?: string }; then?: readonly EnvironmentView[] };

/** Records one exploration that began on `start`. */
export async function recordedKiosk(traceId: string, start: EnvironmentView, acts: readonly RecordedKioskAct[]): Promise<OpenTrace> {
  const scope = traceScope();
  const trace = openTrace(traceId);
  const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5_000, trace: scope.source });
  gateway.traceHolders.add(() => [viewUpdate(start)]);
  const client = await pairClient(gateway, "kiosk.recorded", { domainId: "kiosk" });
  for (const act of acts) {
    const running = scope.within(trace.recorder, () => gateway.executeAction(client.sessionId, { lasting: recordedLasting(act.action), actionType: names.action(act.action), parameters: act.params, target: { ref: String(act.params.target ?? "") } }));
    const { status, view, data, error } = act.answer;
    const payload = { ...(view === undefined ? {} : { view }), ...(data === undefined ? {} : { data }) } as unknown as JsonObject;
    await gateway.receive(client.sessionId, clientMessage("client.action_result", { commandId: running.commandId, status, payload, ...(error === undefined ? {} : { error }) }));
    await running.result;
    for (const next of act.then ?? []) await gateway.receive(client.sessionId, clientMessage("client.state_update", viewUpdate(next)));
  }
  await trace.recorder.close({ terminationReason: "completed", terminationDetail: null });
  await gateway.close();
  return trace;
}

/** Whether a recorded act was sent as one that can last: as its definition says, the environment's own reading of the call aside. */
function recordedLasting(action: string): boolean {
  return (kioskEnvironment.actions as Record<string, { lasting?: unknown }>)[action]?.lasting !== undefined;
}

function viewUpdate(view: EnvironmentView): { metadata: JsonObject; state: JsonObject } {
  return { metadata: { domainId: "kiosk", inputId: names.viewInput }, state: { view: view as unknown as JsonObject } };
}

/** One saved step: its target as the Flow keeps it (the identity record of a node in the view it was saved on), and its other values. */
export type SavedKioskStep = { action: string; params: JsonObject };

/** A target as a saved step keeps it. */
export function savedTarget(view: EnvironmentView, ref: string): JsonObject {
  const node = environmentViewNodes(view).find((each) => each.ref === ref);
  if (node === undefined) throw new Error(`no node ${ref} in the view`);
  return environmentNodeIdentityRecord(kioskRules, node) as unknown as JsonObject;
}

/** Runs saved steps on a recording, stopping at the first that does not succeed unless `goOn`. `waitMs`: the run waits that long for an answer, on a clock that waits as long as it is moved. */
export async function runOnRecording(trace: OpenTrace, steps: readonly SavedKioskStep[], options: { environment?: EnvironmentWithTrace; goOn?: boolean; domain?: ClientGatewayTraceStateDomain; waitMs?: number } = {}): Promise<{ results: FluxIQRuntimeCommandResult[]; report: ClientGatewayTraceStateEngineReport }> {
  const environment = options.environment ?? kioskEnvironment;
  let current: string | undefined;
  const gateway = new ClientGatewayService({ commandTimeoutMs: options.waitMs ?? 60_000, reconcileAnswerMs: 5_000, channelScope: { current: () => current } });
  const advance = async (ms: number): Promise<void> => { if (options.waitMs !== undefined) await new Promise((resolve) => setTimeout(resolve, ms)); };
  const source = { store: trace.store, traceId: trace.traceId };
  const engine = await ClientGatewayTraceStateEngine.load({ ...source, gateway, clock: { advance }, contractVersions: { protocol: CLIENT_GATEWAY_PROTOCOL_VERSION }, domain: options.domain ?? environmentTraceStateDomain(environment, names) });
  const acts = environmentOfflineEngineActs(environment, kioskRules, names)({ gateway, source, projectId: "project.kiosk" });
  engine.attach("scope.kiosk");
  current = "scope.kiosk";
  await engine.deliverOpening();
  const results: FluxIQRuntimeCommandResult[] = [];
  try {
    for (const [index, step] of steps.entries()) {
      const outputId = names.action(step.action);
      const result = await acts.adapter.execute({ kind: "execute_action", commandId: `step.${index}`, outputId, actionType: outputId, parameters: step.params } as FluxIQRuntimeCommand, {} as FluxIQRuntimeExecutionContext);
      results.push(result);
      await engine.settled();
      if (result.status !== "succeeded" && options.goOn !== true) break;
    }
    return { results, report: engine.report() };
  } finally {
    acts.close();
    await gateway.close();
  }
}

/** The walk over a recording, and what a view the run shows is to it: for what a run does before the recording's next view reaches it. */
export async function walked(trace: OpenTrace): Promise<{ walk: ClientGatewayTraceStateWalker; on(view: EnvironmentView): ClientGatewayTraceStateSight }> {
  const domain = environmentTraceStateDomain(kioskEnvironment, names);
  const events = await trace.events();
  const { calls } = clientGatewayTraceStateRecordedCalls(events, new ClientGatewayTraceStateShown(events, domain));
  return {
    walk: new ClientGatewayTraceStateWalker(clientGatewayTraceStateRecording({ calls, domain }), domain),
    on: (view) => domain.sightOf!({ from: "update", payload: viewUpdate(view) })!
  };
}

/** A command as it is sent to the client: its targets by the client's refs. */
export function sent(action: string, params: JsonObject): ClientGatewayTraceOperation {
  return readClientGatewayTraceOperation({ actionType: names.action(action), parameters: params, target: { ref: String(params.target ?? "") } });
}
