// A fake FluxNode service for the chat's tests (t1114 I-5, I-10): it records every start with its caller, holds
// the names registered in it, and ends each run at once with the ending a test asks for. No model, no browser.

import type { FluxNodeCaller } from "../../../../framework/automation-service/service/fluxnode/index.ts";
import type { FluxNodeRunRequest, FluxNodeRunResult, FluxNodeRunStateBody } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioConversationEnvironments } from "../environments.ts";
import type { AutomationStudioConversationFluxNodes } from "../port.ts";

type Ending = Partial<Pick<FluxNodeRunResult, "status" | "path" | "waitingFor" | "waitingReason" | "resumeHandle" | "attemptId">> & { label?: "confirmed" | "unverified" };

export type FakeFluxNodes = AutomationStudioConversationFluxNodes & {
  /** Every start, in order, with who asked. */
  started: Array<{ caller: FluxNodeCaller; request: FluxNodeRunRequest }>;
  /** Names a start by name finds; a spec start registers its name. */
  registered: Set<string>;
  /** How the next runs end; the last one repeats. */
  endings: Ending[];
};

/** Environments that name one runtime for every project: a kiosk's unless a test names another, so nothing assumes the web. */
export function fakeEnvironments(runtime = "kiosk"): AutomationStudioConversationEnvironments & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async runtimeOf(projectId) {
      asked.push(projectId);
      return runtime;
    }
  };
}

/**
 * `flows` is each Flow of the home project a `flow` request may name, with the FluxNode it runs as (as the service
 * resolves it, `service/fluxnode/by-flow/`); a Flow it does not hold is refused as the service refuses one.
 */
export function fakeFluxNodes(options: { registered?: readonly string[]; endings?: Ending[]; flows?: Readonly<Record<string, string>> } = {}): FakeFluxNodes {
  const runs = new Map<string, FluxNodeRunStateBody>();
  const started: FakeFluxNodes["started"] = [];
  const registered = new Set(options.registered ?? []);
  const endings: Ending[] = options.endings ?? [{ status: "achieved", label: "confirmed" }];
  const fake: FakeFluxNodes = {
    started,
    registered,
    endings,
    async start(caller, request) {
      if (request.flow !== undefined && options.flows?.[request.flow.flowId] === undefined) return { ok: false, refusal: { code: "invalid_request", message: "No Flow with the id given as flow.flowId is in the project given as context.home." } };
      const ofFlow = request.flow === undefined ? undefined : options.flows?.[request.flow.flowId];
      const name = request.spec?.name ?? request.name ?? ofFlow ?? [...runs.values()].find((run) => run.result?.resumeHandle === request.resumeHandle)?.name;
      if (request.name !== undefined && !registered.has(request.name)) return { ok: false, refusal: { code: "unknown_fluxnode", message: "No FluxNode has that name." } };
      if (name === undefined) return { ok: false, refusal: { code: "unknown_run", message: "That resume handle names no run this engine can continue." } };
      if (request.spec) registered.add(request.spec.name);
      started.push({ caller, request });
      const runId = `fnr-${started.length}`;
      const ending = endings.length > 1 ? endings.shift()! : endings[0]!;
      runs.set(runId, stateOf(runId, name, ending));
      return { ok: true, value: { runId, name } };
    },
    async get(_caller, runId) {
      const run = runs.get(runId);
      return run ? { ok: true, value: run } : { ok: false, refusal: { code: "unknown_run", message: "No such run." } };
    },
    async list(_caller, query) {
      const listed = [...runs.values()].filter((run) => query.name === undefined || run.name === query.name).reverse();
      return { ok: true, value: { runs: listed.map((run) => ({ runId: run.runId, name: run.name, state: run.state, startedAt: run.startedAt, cost: run.cost })) } };
    }
  };
  return fake;
}

function stateOf(runId: string, name: string, ending: Ending): FluxNodeRunStateBody {
  const status = ending.status ?? "achieved";
  const label = ending.label ?? (status === "achieved" ? "confirmed" : "unverified");
  const cost = { calls: 0, tokens: 0, usd: 0 };
  const result = {
    runId, name, flowId: `flow.${name}`, flowPath: `nodes/${name.replaceAll(".", "/")}`, status,
    verdict: label === "confirmed" ? { label, by: "judge" as const } : { label },
    path: ending.path ?? "explored", cost, timings: { startedAt: 1, endedAt: 2, durationMs: 1 },
    ...(ending.resumeHandle === undefined ? {} : { resumeHandle: ending.resumeHandle }),
    ...(ending.waitingFor === undefined ? {} : { waitingFor: ending.waitingFor }),
    ...(ending.waitingReason === undefined ? {} : { waitingReason: ending.waitingReason }),
    ...(ending.attemptId === undefined ? {} : { attemptId: ending.attemptId })
  } as FluxNodeRunResult;
  return { runId, name, state: status, startedAt: 1, eventsPath: `/runs/${runId}/events`, cost, result };
}
