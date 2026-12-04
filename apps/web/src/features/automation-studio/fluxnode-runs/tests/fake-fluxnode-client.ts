// A fake of the SDK client's run calls, for provider-free tests: it records what the panel sends and plays back
// the events a test gives it, ending with the run's result.

import type { PanelFluxNodeClient } from "../panel-client";

type Sent = { flowId: string; home: string } & NonNullable<Parameters<PanelFluxNodeClient["startFlowRun"]>[2]>;

export type FakeFluxNodeOptions = {
  /** Events before the end, each without `runId`, `seq` and `at`. */
  events?: Array<Record<string, unknown>>;
  /** Fields of the run's result, over an achieved, explored one. */
  result?: Record<string, unknown>;
  /** A refusal every start answers with. */
  refuseAll?: { apiCode: string; message: string };
  /** A plain error every start throws after being recorded, as a lost connection does. */
  failStart?: string;
  /** A refusal every `startRun` answers with, as the SDK throws one. */
  refuseResume?: { apiCode: string; message: string; issues?: Array<{ path: string; code: string; message: string }> };
  /** Runs `listRuns` lists, newest first, with the result `getRun` answers for each. */
  runs?: Array<{ runId: string; name: string; state: string; startedAt: number; endedAt?: number; result?: Record<string, unknown> }>;
  /** How many runs one page of `listRuns` holds; all of them when absent. */
  pageSize?: number;
  /** What `control` and `stop` throw, as a refusal. */
  failControl?: string;
};

export function fakeFluxNodeClient(options: FakeFluxNodeOptions = {}) {
  const started: Sent[] = [];
  const answers: Array<{ runId: string; answer: unknown }> = [];
  const stopped: string[] = [];
  const controls: Array<{ runId: string; action: string }> = [];
  const resumed: Array<Record<string, unknown>> = [];
  const result = (name: string) => ({
    runId: "run-1",
    name,
    flowId: "flow.blank",
    flowPath: `nodes/${name}`,
    status: "achieved",
    verdict: { label: "confirmed" },
    path: "explored",
    cost: { calls: 1, tokens: 10, usd: 0.01 },
    timings: { startedAt: 1, endedAt: 2, durationMs: 1 },
    ...options.result
  });
  let lastName = "node";
  const client = {
    started,
    answers,
    stopped,
    controls,
    resumed,
    startRun: async (request: Record<string, unknown>) => {
      resumed.push(structuredClone(request));
      if (options.refuseResume) throw Object.assign(new Error(options.refuseResume.message), options.refuseResume);
      return { runId: `run-${resumed.length + 1}`, name: lastName, state: "running", startedAt: 1, eventsPath: "/x", cost: { calls: 0, tokens: 0, usd: 0 } };
    },
    listRuns: async (query: { name?: string; state?: string; cursor?: string } = {}) => {
      const matching = (options.runs ?? []).filter((run) => (query.name === undefined || run.name === query.name) && (query.state === undefined || run.state === query.state));
      const from = query.cursor === undefined ? 0 : matching.findIndex((run) => run.runId === query.cursor) + 1;
      const page = matching.slice(from, from + (options.pageSize ?? matching.length));
      const more = from + page.length < matching.length && page.length > 0;
      return { runs: page.map(({ result: _result, ...run }) => ({ ...run, cost: { calls: 0, tokens: 0, usd: 0 } })), ...(more ? { nextCursor: page.at(-1)!.runId } : {}) };
    },
    startFlowRun: async (flowId: string, home: string, request: NonNullable<Parameters<PanelFluxNodeClient["startFlowRun"]>[2]> = {}) => {
      started.push({ flowId, home, ...request });
      if (options.failStart) throw new Error(options.failStart);
      if (options.refuseAll) throw Object.assign(new Error(options.refuseAll.message), { apiCode: options.refuseAll.apiCode });
      lastName = `panel.${flowId}`;
      return { runId: "run-1", name: lastName, state: "running", startedAt: 1, eventsPath: "/api/fluxnode/v1/runs/run-1/events", cost: { calls: 0, tokens: 0, usd: 0 } };
    },
    follow: async function* (runId: string) {
      let seq = 0;
      for (const event of options.events ?? []) {
        seq += 1;
        yield { runId, seq, at: seq, ...event };
      }
      seq += 1;
      yield { type: "ended", runId, seq, at: seq, result: result(lastName) };
    },
    answer: async (runId: string, answer: unknown) => { answers.push({ runId, answer }); },
    control: async (runId: string, action: string) => {
      if (options.failControl) throw new Error(options.failControl);
      controls.push({ runId, action });
    },
    stop: async (runId: string) => {
      if (options.failControl) throw new Error(options.failControl);
      stopped.push(runId);
      return { runId, name: lastName, state: "stopped", startedAt: 1, eventsPath: "/x", cost: { calls: 0, tokens: 0, usd: 0 }, result: result(lastName) };
    },
    getRun: async (runId: string) => ({ ...(options.runs ?? []).find((run) => run.runId === runId), runId, name: lastName, state: "running", startedAt: 1, eventsPath: "/x", cost: { calls: 0, tokens: 0, usd: 0 } })
  };
  return client as unknown as PanelFluxNodeClient & Pick<typeof client, "started" | "answers" | "stopped" | "controls" | "resumed">;
}
