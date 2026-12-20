import { describe, expect, it } from "vitest";
import {
  extractTemplateRequiredNodes,
  extractTemplateTargetDigests,
  hasSecretTemplateParam,
  parameterizePredictionAction,
  resolvePredictionTemplate
} from "../index.ts";

describe("next-action prediction templates", () => {
  it("parameterizes inputs, node handles, and literals while rejecting secret params", () => {
    const parameterized = parameterizePredictionAction({
      toolId: "env.panel",
      actionId: "apply",
      params: {
        target: "ephemeral_handle_9",
        query: "status-check",
        nested: { count: 3, items: ["ephemeral_handle_9", "fixed"] }
      },
      inputs: { queryText: "status-check" },
      nodeIdToIdentityDigest: new Map([["ephemeral_handle_9", "digest_node_9"]])
    });
    expect(parameterized).toEqual({
      ok: true,
      template: {
        toolId: "env.panel",
        actionId: "apply",
        params: {
          target: { $ref: "digest_node_9" },
          query: { $input: "queryText" },
          nested: { count: { $literal: 3 }, items: [{ $ref: "digest_node_9" }, { $literal: "fixed" }] }
        }
      }
    });

    const blockedByName = parameterizePredictionAction({
      toolId: "env.panel",
      actionId: "apply",
      params: { pinCode: "1234" },
      secretParamNames: ["pinCode"]
    });
    expect(blockedByName).toEqual({ ok: false, reason: "secret_bound", param: "pinCode" });

    const blockedByMarker = parameterizePredictionAction({
      toolId: "env.panel",
      actionId: "apply",
      params: { payload: { secret: true, value: "hidden" } }
    });
    expect(blockedByMarker).toEqual({ ok: false, reason: "secret_bound", param: "payload" });

    const blockedByPredicate = parameterizePredictionAction({
      toolId: "env.panel",
      actionId: "apply",
      params: { privateEntry: "x" },
      isSecretParamName: (name) => name.startsWith("private")
    });
    expect(blockedByPredicate).toEqual({ ok: false, reason: "secret_bound", param: "privateEntry" });
  });

  it("resolves bindings cleanly and blocks secret, missing input, unresolved ref, and malformed bindings", () => {
    const template = {
      toolId: "env.panel",
      actionId: "open",
      params: {
        target: { $ref: "digest_1" },
        filter: { $input: "filterName" },
        mode: { $literal: "compact" },
        extra: { nested: { $ref: "digest_2" } }
      }
    };
    const resolved = resolvePredictionTemplate(template, {
      inputs: { filterName: "active" },
      resolveRef: (digest) => (digest === "digest_1" ? "live_1" : digest === "digest_2" ? "live_2" : undefined)
    });
    expect(resolved).toEqual({
      ok: true,
      params: {
        target: "live_1",
        filter: "active",
        mode: "compact",
        extra: { nested: "live_2" }
      },
      targetIdentityDigests: ["digest_1", "digest_2"]
    });
    expect(extractTemplateTargetDigests(template)).toEqual(["digest_1", "digest_2"]);
    expect(extractTemplateRequiredNodes(template)).toEqual([
      { identityDigest: "digest_1", action: "open" },
      { identityDigest: "digest_2", action: "open" }
    ]);

    expect(
      resolvePredictionTemplate(
        { toolId: "env.panel", params: { hidden: { $literal: "x" } } },
        { secretParamNames: ["hidden"] }
      )
    ).toEqual({ ok: false, reason: "secret_bound", param: "hidden" });

    expect(
      resolvePredictionTemplate(
        { toolId: "env.panel", params: { nested: { $secret: "x" } } },
        {}
      )
    ).toEqual({ ok: false, reason: "secret_bound", param: "nested" });

    expect(
      resolvePredictionTemplate(
        { toolId: "env.panel", params: { filter: { $input: "missing" } } },
        { inputs: {} }
      )
    ).toEqual({ ok: false, reason: "missing_input", param: "missing" });

    expect(
      resolvePredictionTemplate(
        { toolId: "env.panel", params: { target: { $ref: "digest_gone" } } },
        { resolveRef: () => undefined }
      )
    ).toEqual({ ok: false, reason: "unresolved_ref", param: "target" });

    expect(
      resolvePredictionTemplate(
        { toolId: "env.panel", params: { bad: { $input: "a", $literal: "b" } } },
        {}
      )
    ).toEqual({ ok: false, reason: "invalid_binding", param: "bad" });

    expect(
      hasSecretTemplateParam({ toolId: "env.panel", params: { nested: { secret: true } } })
    ).toBe(true);
    expect(
      hasSecretTemplateParam({ toolId: "env.panel", params: { label: { $literal: "ok" } } })
    ).toBe(false);
  });
});
