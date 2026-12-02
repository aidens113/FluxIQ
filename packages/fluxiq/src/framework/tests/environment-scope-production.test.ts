// @fluxiq-test-group real-sql
// The environment's scope is checked in production (t1114 phase B2, c6): `new FluxIQ(...)` always binds the
// FluxNode scope port, over the environments `registerEnvironment` records on the runtime bundle. A FluxNode on an
// environment's runtime starts only where that environment's start and scope allow it, and a FluxNode on the process's
// own fallback domain (no environment definition registered, as the web domain runs today) is not refused by it.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineEnvironment, type Environment } from "@fluxiq/contracts/environment-nodes";
import { parseFluxNodeRunRequest, type FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import { registerEnvironment } from "../environments/index.ts";
import { kioskEnvironment } from "../environments/tests/made-up-environment.ts";
import { FluxIQ } from "../index.ts";
import { KIOSK_OWNER, kioskSpec } from "./kiosk-fluxnode-lane.ts";

vi.setConfig({ testTimeout: 120_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

async function instance(environment: Environment | undefined, domainId: string | undefined): Promise<FluxIQ> {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-env-scope-"));
  const options = { rootDir: root, ...(domainId ? { domainId } : {}), loadEnv: false, envFiles: [], modelProvidersEnabled: false };
  const setup = FluxIQ.create(options);
  try { await setup.setup(); } finally { await setup.close(); }
  const fluxiq = FluxIQ.create(options);
  cleanups.push(async () => {
    await fluxiq.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  if (environment) registerEnvironment(fluxiq, environment);
  return fluxiq;
}

function request(body: unknown): FluxNodeRunRequest {
  const parsed = parseFluxNodeRunRequest(body);
  if (!parsed.ok) throw new Error(`a bad request in the test: ${JSON.stringify(parsed.issues)}`);
  return parsed.value as FluxNodeRunRequest;
}

async function startAndStop(fluxiq: FluxIQ, body: unknown) {
  const started = await fluxiq.programs.fluxNodes.start(KIOSK_OWNER, request(body));
  if (started.ok) await fluxiq.programs.fluxNodes.stop(KIOSK_OWNER, started.value.runId, { reason: "The test only checks admission." });
  return started;
}

const restricted = { acts: [], apps: ["ticketing"] };

describe("a FluxNode's environment scope is checked by a production FluxIQ", () => {
  it("starts a FluxNode the environment's start and scope allow", async () => {
    const env = defineEnvironment({ ...kioskEnvironment, scope: { start: () => true, allows: () => true } });
    const fluxiq = await instance(env, env.id);
    expect((await startAndStop(fluxiq, { spec: kioskSpec({ scope: restricted }) })).ok).toBe(true);
    expect((await startAndStop(fluxiq, { spec: kioskSpec() })).ok).toBe(true);
  });

  it("refuses a start the environment refuses, with its cause, before anything starts", async () => {
    const env = defineEnvironment({ ...kioskEnvironment, scope: { start: () => "Start from the ticket screen." } });
    const fluxiq = await instance(env, env.id);
    const started = await startAndStop(fluxiq, { spec: kioskSpec() });
    expect(started).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: "Start from the ticket screen." } });
  });

  it("refuses a scope the environment refuses, and one it cannot judge", async () => {
    const refuses = await instance(defineEnvironment({ ...kioskEnvironment, scope: { allows: () => false } }), kioskEnvironment.id);
    expect(await startAndStop(refuses, { spec: kioskSpec({ scope: restricted }) })).toMatchObject({ ok: false, refusal: { message: expect.stringMatching(/does not let this FluxNode's scope run there/u) } });
    const cannotJudge = await instance(kioskEnvironment, kioskEnvironment.id);
    expect(await startAndStop(cannotJudge, { spec: kioskSpec({ scope: restricted }) })).toMatchObject({ ok: false, refusal: { message: expect.stringMatching(/does not let this FluxNode's scope run there/u) } });
  });

  it("refuses a runtime whose bundle has no environment record, and a start check that throws", async () => {
    const fluxiq = await instance(undefined, undefined);
    fluxiq.runtimeBundles.register({ runtime: "kiosk", domainId: "kiosk-bare" });
    expect(await startAndStop(fluxiq, { spec: kioskSpec() })).toMatchObject({ ok: false, refusal: { message: expect.stringMatching(/No environment here is known/u) } });
    const throwing = await instance(defineEnvironment({ ...kioskEnvironment, scope: { start: () => { throw new Error("broken"); } } }), kioskEnvironment.id);
    expect(await startAndStop(throwing, { spec: kioskSpec() })).toMatchObject({ ok: false, refusal: { message: expect.stringMatching(/could not check this FluxNode's start/u) } });
  });

  it("does not refuse a FluxNode on the fallback domain, which registered no environment definition", async () => {
    const fluxiq = await instance(undefined, undefined);
    expect(fluxiq.runtimeBundles.multiple).toBe(false);
    const started = await startAndStop(fluxiq, { spec: kioskSpec({ runtime: "web", start: "https://market.example/", scope: restricted }) });
    expect(started.ok).toBe(true);
  });
});
