import { describe, expect, it } from "vitest";
import {
  computeActionKey,
  computeCoarseStateSignature,
  computeIntentKey,
  computeSettledStateSignature,
  computeTransitionKey
} from "../index.ts";

describe("next-action prediction signatures", () => {
  it("computes stable 64-char sha256 coarse signatures independent of action order and secret attrs", () => {
    const first = computeCoarseStateSignature({
      routeDigest: "route_a",
      availableActions: ["submit", "open"],
      lastNodeRole: "entry",
      lastNodeStatus: "ready",
      nodes: [
        {
          identityDigest: "node_1",
          actions: ["open", "focus"],
          attrs: { secretValue: "alpha" },
          secretAttrNames: ["secretValue"]
        }
      ]
    });
    const second = computeCoarseStateSignature({
      routeDigest: "route_a",
      availableActions: ["open", "focus", "submit"],
      lastNodeRole: "entry",
      lastNodeStatus: "ready",
      nodes: [
        {
          identityDigest: "node_different_handle",
          actions: ["submit"],
          attrs: { secretValue: "beta_changed" },
          secretAttrNames: ["secretValue"]
        }
      ]
    });
    expect(first).toMatch(/^[a-f0-9]{64}$/u);
    expect(second).toBe(first);
  });

  it("changes coarse signature when route, action set, role, or status differs", () => {
    const base = computeCoarseStateSignature({
      routeDigest: "route_a",
      availableActions: ["open"],
      lastNodeRole: "panel",
      lastNodeStatus: "idle"
    });
    expect(
      computeCoarseStateSignature({
        routeDigest: "route_b",
        availableActions: ["open"],
        lastNodeRole: "panel",
        lastNodeStatus: "idle"
      })
    ).not.toBe(base);
    expect(
      computeCoarseStateSignature({
        routeDigest: "route_a",
        availableActions: ["open", "close"],
        lastNodeRole: "panel",
        lastNodeStatus: "idle"
      })
    ).not.toBe(base);
    expect(
      computeCoarseStateSignature({
        routeDigest: "route_a",
        availableActions: ["open"],
        lastNodeRole: "dialog",
        lastNodeStatus: "idle"
      })
    ).not.toBe(base);
    expect(
      computeCoarseStateSignature({
        routeDigest: "route_a",
        availableActions: ["open"],
        lastNodeRole: "panel",
        lastNodeStatus: "pending"
      })
    ).not.toBe(base);
  });

  it("computes settled signatures independent of node/key order while stripping secret attributes", () => {
    const left = computeSettledStateSignature({
      routeDigest: "route_main",
      nodes: [
        {
          identityDigest: "n2",
          actions: ["b", "a"],
          attrs: { count: 2, label: "two", hidden: "secret_one" },
          secretAttrNames: ["hidden"]
        },
        {
          identityDigest: "n1",
          actions: ["open"],
          attrs: { wrapped: { $secret: "never_hash_me" }, flag: true }
        }
      ]
    });
    const right = computeSettledStateSignature({
      routeDigest: "route_main",
      nodes: [
        {
          identityDigest: "n1",
          actions: ["open"],
          attrs: { flag: true, wrapped: { $secret: "different_value" } }
        },
        {
          identityDigest: "n2",
          actions: ["a", "b"],
          attrs: { hidden: "secret_two", label: "two", count: 2 },
          secretAttrNames: ["hidden"]
        }
      ]
    });
    expect(left).toMatch(/^[a-f0-9]{64}$/u);
    expect(right).toBe(left);
  });

  it("distinguishes intent keys across bigram context fields and separates transition tiers", () => {
    const baseIntent = computeIntentKey({
      lastToolId: "env.panel",
      lastActionId: "open",
      lastResultCode: "ok",
      lastEffectApplied: true,
      claimedRole: "reader",
      priorIntentKey: "prior_1"
    });
    const changedPrior = computeIntentKey({
      lastToolId: "env.panel",
      lastActionId: "open",
      lastResultCode: "ok",
      lastEffectApplied: true,
      claimedRole: "reader",
      priorIntentKey: "prior_2"
    });
    expect(baseIntent).toMatch(/^[a-f0-9]{64}$/u);
    expect(changedPrior).not.toBe(baseIntent);

    const settledKey = computeTransitionKey("env_a", "settled", "sig_1", baseIntent);
    const coarseKey = computeTransitionKey("env_a", "coarse", "sig_1", baseIntent);
    const otherEnvKey = computeTransitionKey("env_b", "settled", "sig_1", baseIntent);
    expect(settledKey).not.toBe(coarseKey);
    expect(settledKey).not.toBe(otherEnvKey);

    const actionOne = computeActionKey({ toolId: "env.panel", actionId: "read", params: { b: 2, a: 1 } });
    const actionTwo = computeActionKey({ toolId: "env.panel", actionId: "read", params: { a: 1, b: 2 } });
    expect(actionOne).toBe(actionTwo);
  });
});
