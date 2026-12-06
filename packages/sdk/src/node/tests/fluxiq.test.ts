// The Node entry's `FluxIQ.connect`: a server credential used as given, a signing api-key proven by the key
// exchange and never sent, and the Node conveniences (environment, chain) still resolving the server and key.
import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import { afterEach, describe, expect, it } from "vitest";
import { SdkError } from "../../errors/index.ts";
import { generateKeyPair } from "../../keys/index.ts";
import { checkedListingsScenario } from "../../tests/fake-engine/checked-listings-scenario.ts";
import { listingsNode } from "../../tests/fake-engine/listings-node.ts";
import { recordingFetch } from "../../tests/fake-engine/recording-fetch.ts";
import { startKeyedEngine, type KeyedEngine } from "../../tests/fake-engine/start-keyed-engine.ts";
import { FluxIQ as BrowserFluxIQ } from "../../client/index.ts";
import { FluxIQ } from "../index.ts";

let keyed: KeyedEngine | undefined;
afterEach(async () => {
  await keyed?.engine.close();
  keyed = undefined;
});

describe("FluxIQ.connect (Node)", () => {
  it("proves a signing api-key credential by the key exchange and never sends the key", async () => {
    keyed = await startKeyedEngine({ scenario: checkedListingsScenario() });
    const fluxiq = await FluxIQ.connect({ url: keyed.engine.url, credential: { type: "api-key", key: keyed.privateKeyPem }, env: {}, cwd: process.cwd() });
    expect(fluxiq).toBeInstanceOf(BrowserFluxIQ);
    const run = await fluxiq.run(listingsNode(), { query: "lens hood", country: "UK", count: 3 });
    expect(run.status).toBe("achieved");
    const start = keyed.engine.requests.find((request) => request.method === "POST" && request.path === "/api/fluxnode/v1/runs");
    expect(start?.bearer).toBe(true);
    expect(JSON.stringify(keyed.engine.requests)).not.toContain(keyed.privateKeyPem.slice(30, 60));
  });

  it("uses a bearer credential as given, at the address FLUXIQ_ENDPOINT names", async () => {
    const recorder = recordingFetch();
    const fluxiq = await FluxIQ.connect({ credential: { type: "paired-client", token: "pair_9" }, env: { FLUXIQ_ENDPOINT: "https://fluxiq.example.org" }, cwd: process.cwd(), fetch: recorder.fetch });
    await fluxiq.getRun("run_1");
    expect(recorder.calls.map((call) => [call.url, call.headers.authorization])).toEqual([["https://fluxiq.example.org/api/fluxnode/v1/runs/run_1", "Bearer pair_9"]]);
  });

  it("refuses a credential beside apiKey, keyFile or profile", async () => {
    const error = await FluxIQ.connect({ credential: { type: "panel-session" }, profile: "default", env: {}, cwd: process.cwd() }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SdkError);
    expect((error as SdkError).code).toBe("connection");
  });

  it("refuses a plain-http address off this computer from the environment", async () => {
    // An explicit key stops the chain before it would read this machine's ~/.fluxiq.
    const error = await FluxIQ.connect({ apiKey: generateKeyPair().privateKeyPem, env: { FLUXIQ_ENDPOINT: "http://10.0.0.5:3000" }, cwd: process.cwd() }).catch((caught: unknown) => caught);
    expect((error as SdkError).issues.map((issue) => issue.code)).toEqual(["connection.url"]);
  });

  it("takes a plain-http address off this computer only with allowUnencryptedConnection, and never with a key", async () => {
    const recorder = recordingFetch();
    const env = { FLUXIQ_ENDPOINT: "http://10.0.0.5:3000" };
    const fluxiq = await FluxIQ.connect({ credential: { type: "paired-client", token: "pair_9" }, env, cwd: process.cwd(), fetch: recorder.fetch, allowUnencryptedConnection: true });
    await fluxiq.getRun("run_1");
    expect(recorder.calls.map((call) => call.url)).toEqual(["http://10.0.0.5:3000/api/fluxnode/v1/runs/run_1"]);
    const withKey = await FluxIQ.connect({ apiKey: generateKeyPair().privateKeyPem, env, cwd: process.cwd(), allowUnencryptedConnection: true }).catch((caught: unknown) => caught);
    expect((withKey as SdkError).message).toMatch(/never allowed with an API key/u);
  });

  it("still finds the key through the chain and proves it", async () => {
    keyed = await startKeyedEngine({ scenario: checkedListingsScenario() });
    const fluxiq = await FluxIQ.connect({ env: { FLUXIQ_ENDPOINT: keyed.engine.url, FLUXIQ_KEY: keyed.privateKeyPem }, cwd: process.cwd(), settings: { offlineEngine: false, budgetUsd: 0.5, deadlines: { llmCallMs: 25_000 }, startingHumanness: 20 } });
    await fluxiq.run(listingsNode(), { query: "lens hood", country: "UK", count: 3 });
    const start = keyed.engine.requests.find((request) => request.method === "POST" && request.path === "/api/fluxnode/v1/runs");
    expect(start?.bearer).toBe(true);
    expect((start?.body as { context?: unknown }).context).toEqual({ clientSettings: { offlineEngine: false, budgetUsd: 0.5, deadlines: { llmCallMs: 25_000 }, startingHumanness: 20 } });
  });

  it("refuses an access-only setting at connect time with a clear message", async () => {
    const recorder = recordingFetch();
    const error = await FluxIQ.connect({
      credential: { type: "paired-client", token: "pair_9" },
      env: { FLUXIQ_ENDPOINT: "https://fluxiq.example.org" },
      cwd: process.cwd(),
      fetch: recorder.fetch,
      settings: { permissions: { askAtStart: "always" } } as unknown as FluxIQClientSettings
    }).catch((caught: unknown) => caught);
    expect(recorder.calls).toEqual([]);
    expect(error).toBeInstanceOf(SdkError);
    expect((error as SdkError).code).toBe("connection");
    expect((error as SdkError).message).toContain("permissions.askAtStart");
    expect((error as SdkError).message.toLowerCase()).toContain("client");
    expect((error as SdkError).message).toMatch(/server's settings file or the panel/u);
  });
});
