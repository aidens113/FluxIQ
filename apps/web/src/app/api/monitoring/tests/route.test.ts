import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "monitoring-route-"));
vi.mock("../../../../lib/fluxiq", () => ({ resolveFluxIQWebHostRoot: () => dir }));
const { GET } = await import("../route");

const ask = (authorization?: string) => GET(new Request("http://x/api/monitoring", { headers: authorization ? { authorization } : {} }));

beforeAll(() => {
  mkdirSync(path.join(dir, ".fluxiq", "platform", "backup"), { recursive: true });
  writeFileSync(path.join(dir, "token"), "monitor-secret");
});
afterEach(() => { delete process.env.FLUXIQ_MONITORING_TOKEN_FILE; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("GET /api/monitoring", () => {
  it("does not exist without a token file", async () => expect((await ask("Bearer monitor-secret")).status).toBe(404));
  it("refuses a missing or wrong bearer token", async () => {
    process.env.FLUXIQ_MONITORING_TOKEN_FILE = path.join(dir, "token");
    expect((await ask()).status).toBe(401);
    expect((await ask("Bearer nope")).status).toBe(401);
  });
  it("answers status and alerts, and a failed backup shows as a code with no path or id", async () => {
    process.env.FLUXIQ_MONITORING_TOKEN_FILE = path.join(dir, "token");
    const ok = await ask("Bearer monitor-secret");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ alerts: expect.any(Array), status: expect.stringMatching(/^(ok|degraded|failing)$/u) });
    writeFileSync(path.join(dir, ".fluxiq", "platform", "backup", "status.json"), JSON.stringify({ schema: 1, lastAttemptAt: new Date().toISOString(), lastSuccessAt: null, lastFailure: { at: new Date().toISOString(), code: "upload_failed" } }));
    const text = await (await ask("Bearer monitor-secret")).text();
    expect(JSON.parse(text).status).toBe("failing");
    expect(text).toContain("upload_failed");
    expect(text).not.toContain(dir);
    expect(text).not.toContain("monitor-secret");
  });
});
