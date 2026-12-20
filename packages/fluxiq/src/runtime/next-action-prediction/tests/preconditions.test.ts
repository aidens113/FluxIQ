import { describe, expect, it } from "vitest";
import { verifyPredictionPreconditions } from "../index.ts";

describe("next-action prediction preconditions", () => {
  const baseSnapshot = {
    routeDigest: "route_1",
    nodes: [
      {
        identityDigest: "node_a",
        actions: ["read", "open"],
        attrs: { state: "ready", count: 2 }
      },
      {
        identityDigest: "node_b",
        actions: ["inspect"],
        attrs: { confidential: "xyz" },
        secretAttrNames: ["confidential"]
      }
    ]
  };

  it("passes when route, unique node resolution, offered action, and non-secret attrs match", () => {
    expect(
      verifyPredictionPreconditions(
        {
          routeDigest: "route_1",
          requiredNodes: [{ identityDigest: "node_a", action: "open", attrs: { state: "ready", count: 2 } }]
        },
        baseSnapshot
      )
    ).toEqual({ ok: true });
  });

  it("fails on route mismatch, missing node, ambiguous node, missing action, or attr contradiction", () => {
    expect(
      verifyPredictionPreconditions(
        { routeDigest: "route_2", requiredNodes: [] },
        baseSnapshot
      )
    ).toEqual({ ok: false, reason: "route_mismatch" });

    expect(
      verifyPredictionPreconditions(
        { requiredNodes: [{ identityDigest: "node_missing" }] },
        baseSnapshot
      )
    ).toEqual({ ok: false, reason: "missing_node", identityDigest: "node_missing" });

    expect(
      verifyPredictionPreconditions(
        { requiredNodes: [{ identityDigest: "node_dup" }] },
        {
          nodes: [
            { identityDigest: "node_dup", actions: ["open"] },
            { identityDigest: "node_dup", actions: ["open"] }
          ]
        }
      )
    ).toEqual({ ok: false, reason: "ambiguous_node", identityDigest: "node_dup" });

    expect(
      verifyPredictionPreconditions(
        { requiredNodes: [{ identityDigest: "node_a", action: "delete" }] },
        baseSnapshot
      )
    ).toEqual({ ok: false, reason: "action_not_offered", identityDigest: "node_a" });

    expect(
      verifyPredictionPreconditions(
        { requiredNodes: [{ identityDigest: "node_a", attrs: { state: "busy" } }] },
        baseSnapshot
      )
    ).toEqual({ ok: false, reason: "attr_contradiction", identityDigest: "node_a" });

    expect(
      verifyPredictionPreconditions(
        { requiredNodes: [{ identityDigest: "node_b", attrs: { confidential: "xyz" } }] },
        baseSnapshot
      )
    ).toEqual({ ok: false, reason: "attr_contradiction", identityDigest: "node_b" });
  });
});
