import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { authorizeMonitoringRequest } from "../authorize-monitoring-request";

const dir = mkdtempSync(path.join(tmpdir(), "monitoring-token-"));
const tokenFile = path.join(dir, "token");
writeFileSync(tokenFile, "monitor-secret\n");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("authorizeMonitoringRequest", () => {
  it("is not enabled without a token file", async () => {
    expect(await authorizeMonitoringRequest({ tokenFile: undefined, authorization: "Bearer monitor-secret" })).toBe("not-enabled");
    expect(await authorizeMonitoringRequest({ tokenFile: "  ", authorization: null })).toBe("not-enabled");
  });
  it("allows the file's token only", async () => {
    expect(await authorizeMonitoringRequest({ tokenFile, authorization: "Bearer monitor-secret" })).toBe("allowed");
    expect(await authorizeMonitoringRequest({ tokenFile, authorization: "Bearer other" })).toBe("denied");
    expect(await authorizeMonitoringRequest({ tokenFile, authorization: "monitor-secret" })).toBe("denied");
    expect(await authorizeMonitoringRequest({ tokenFile, authorization: null })).toBe("denied");
  });
  it("is unavailable when the file cannot be read or is empty", async () => {
    expect(await authorizeMonitoringRequest({ tokenFile: path.join(dir, "missing"), authorization: "Bearer x" })).toBe("unavailable");
    const empty = path.join(dir, "empty");
    writeFileSync(empty, "\n");
    expect(await authorizeMonitoringRequest({ tokenFile: empty, authorization: "Bearer x" })).toBe("unavailable");
  });
});
