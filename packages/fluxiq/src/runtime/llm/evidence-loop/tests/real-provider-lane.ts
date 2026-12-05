// A FluxNode run whose model calls go through the REAL provider adapter (the host's session-key resolver over the DeepSeek
// adapter), with only the network and the credential store stood in: the transport is a function the test passes, the key
// store gives one enabled key. Everything else is a FluxNode run on the lending library, as `service/fluxnode/tests/library-lane.ts`
// builds it: the library's evidence binding, its nodes, one FluxNode service over one real service. The lane there answers with a
// scripted provider; a test of what the provider adapter puts on the wire needs this one (t1130 p2).

import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFluxNodeRunRequest, type FluxNodeRunEvent, type FluxNodeRunRequest, type FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { automationStudioAnswerFirstAttemptPorts } from "../../../../framework/automation-service/service/answer-first/index.ts";
import { fakeLibrary, fakeLibraryBinding, fakeLibraryNodes } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { createFluxNodeService, type FluxNodeCaller } from "../../../../framework/automation-service/service/fluxnode/index.ts";
import { findLoansSpec } from "../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { caller as modelCaller } from "../../../../framework/automation-service/tests/service-bootstrap/tests/fixtures.ts";
import { createAutomationStudioSessionKeyProviderResolver, type AutomationStudioSessionKeyPorts } from "../../index.ts";

const KEY_ID = `secret:${randomUUID()}`;
const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };

/** Secret Keys stood in: one enabled DeepSeek key, released per call. */
function sessionKeyPorts(): AutomationStudioSessionKeyPorts {
  let minted = 0;
  return {
    snapshot: async () => ({ keys: [{ id: KEY_ID, kind: "llm", provider: "deepseek", enabled: true, updatedAtMs: 1 }] }),
    createUseAuthorization: async (input) => {
      minted += 1;
      return { authorizationId: `secret-reveal:${minted}`, keyId: input.id, keyUpdatedAtMs: 1 };
    },
    revealKeyWithAuthorization: async () => ({ value: "test-deepseek-credential" }),
    revokeRevealAuthorization: () => {}
  };
}

/** What a transport is handed: the request's body exactly as it would go on the wire. */
export type WireRequest = { body: string };

/** A FluxNode spec that finds nothing of its own: a run with no check and no judge, named for a DeepSeek model so the real adapter serves it. */
export const realProviderSpec = (over: Partial<FluxNodeSpecInput> = {}): FluxNodeSpecInput => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off", model: "deepseek-flash" }, ...over });

/**
 * Runs one FluxNode to its end through the real provider adapter. `transport` answers each request the adapter sends (a `Response`, as `fetch`
 * does). `prepare` may change the lending library before the run, and `withService` the service before the FluxNode service is built over
 * it (as a person's panel would, between runs). The run's events are returned with the library, for what the test asserts.
 */
export async function runThroughRealProvider(transport: (request: WireRequest) => Response | Promise<Response>, spec: FluxNodeSpecInput = realProviderSpec(), prepare?: (library: ReturnType<typeof fakeLibrary>) => void, withService?: (service: AutomationStudioService) => void) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-real-provider-"));
  const library = fakeLibrary();
  prepare?.(library);
  const resolve = createAutomationStudioSessionKeyProviderResolver({
    decisionTools: false,
    ports: sessionKeyPorts(),
    fetchImpl: (async (_url: unknown, init?: RequestInit) => await transport({ body: String(init?.body) })) as typeof fetch
  });
  const service = new AutomationStudioService({ dataDir, llmEvidenceRuntime: fakeLibraryBinding(library), llmProviderResolver: (input) => resolve(input) });
  service.bindNativeNodeRuntime(fakeLibraryNodes());
  automationStudioAnswerFirstAttemptPorts(service).sleep = async () => undefined;
  withService?.(service);
  const nodes = createFluxNodeService({ service, domainId: "library", modelCaller: modelCaller(), startLocationOf: () => undefined, personWaitMs: 60_000 });
  try {
    const parsed = parseFluxNodeRunRequest({ spec, inputs: { title: "Atlas" } });
    if (!parsed.ok) throw new Error(`a bad request in the test: ${JSON.stringify(parsed.issues)}`);
    const started = await nodes.start(OWNER, parsed.value as FluxNodeRunRequest);
    if (!started.ok) throw new Error(`start refused: ${JSON.stringify(started.refusal)}`);
    const guard = setTimeout(() => void nodes.stop(OWNER, started.value.runId, {}), 90_000);
    const events: FluxNodeRunEvent[] = [];
    try {
      const stream = await nodes.events(OWNER, started.value.runId, 0, new AbortController().signal);
      if (!stream.ok) throw new Error(`events refused: ${JSON.stringify(stream.refusal)}`);
      for await (const event of stream.value) events.push(event);
    } finally {
      clearTimeout(guard);
    }
    const state = await nodes.get(OWNER, started.value.runId);
    return { events, library, result: state.ok ? state.value.result : undefined };
  } finally {
    await service.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  }
}
