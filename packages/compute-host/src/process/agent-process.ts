import { ComputeHostAgent, ComputeHostKey, computeExecutorLinkClient, computeHttpJson, dialComputeWebSocket } from "fluxiq/platform";
import { COMPUTE_AGENT_VERSION } from "./agent-version.ts";
import { ComputeHostStateFiles } from "./state-files.ts";

/** `agent`: the network-facing process. It holds no Docker socket and reaches the executor over `/link`. */
export async function runComputeAgent(log: (line: string) => void): Promise<number> {
  const files = new ComputeHostStateFiles("/state");
  const state = await files.readAgentState();
  const key = ComputeHostKey.fromPem(await files.readKeyPem());
  const stop = new AbortController();
  process.once("SIGTERM", () => stop.abort());
  const agent = new ComputeHostAgent({
    state,
    key,
    executor: computeExecutorLinkClient("/link/executor.sock"),
    facts: async () => ({ ...await files.readFacts(), agentVersion: COMPUTE_AGENT_VERSION }),
    http: {
      get: (path) => computeHttpJson({ origin: state.origin, authority: state.authority, method: "GET", path }),
      post: (path, body) => computeHttpJson({ origin: state.origin, authority: state.authority, method: "POST", path, body })
    },
    dial: (path, headers) => dialComputeWebSocket({ origin: state.origin, path, headers, authority: state.authority }),
    saveCounter: async (counter) => {
      state.counter = counter;
      await files.writeAgentState(state);
    },
    forgetKey: () => files.forgetKey(),
    log
  });
  const ending = await agent.run(stop.signal);
  log(`The compute host agent stopped (${ending}).`);
  return ending === "stopped" ? 0 : 1;
}
