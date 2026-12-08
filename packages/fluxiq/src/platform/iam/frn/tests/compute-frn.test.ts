import { parseFluxIQResourceName } from "@fluxiq/contracts/iam";
import { describe, expect, it } from "vitest";
import { iamComputeFrn } from "../index.ts";

describe("iamComputeFrn", () => {
  it("names the install's own compute with an empty workspace segment", () => {
    expect(iamComputeFrn({ kind: "install" })).toBe("frn:fluxiq:compute::install/this");
    expect(iamComputeFrn({ kind: "install" }, { type: "pool", id: "default" })).toBe("frn:fluxiq:compute::pool/default");
    expect(parseFluxIQResourceName(iamComputeFrn({ kind: "install" }, { type: "host", id: "h1" }))).toEqual({ service: "compute", workspaceId: null, resourceType: "host", resourceId: "h1" });
  });

  it("names a workspace's own pool, host and cloud account inside that workspace", () => {
    expect(iamComputeFrn({ kind: "workspace", workspaceId: "ws1" }, { type: "pool", id: "own" })).toBe("frn:fluxiq:compute:ws1:pool/own");
    expect(iamComputeFrn({ kind: "workspace", workspaceId: "ws1" }, { type: "cloud-account", id: "a1" })).toBe("frn:fluxiq:compute:ws1:cloud-account/a1");
  });

  it("refuses a workspace action on no resource and an id the grammar refuses", () => {
    expect(() => iamComputeFrn({ kind: "workspace", workspaceId: "ws1" })).toThrow(TypeError);
    expect(() => iamComputeFrn({ kind: "install" }, { type: "pool", id: "a/b" })).toThrow(TypeError);
  });
});
