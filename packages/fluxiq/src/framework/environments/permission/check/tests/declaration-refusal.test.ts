// The flag that says whether a call must declare what it would lastingly do is
// read for what it is: nothing but `false`, or no flag, lets a call by unsaid.

import { defineEnvironment, z } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { environmentDeclarationRefusal } from "../index.ts";

const desk = defineEnvironment({
  id: "desk",
  title: "Desk",
  runtime: "desk",
  attributes: { label: { showToModel: true, weight: 10 } },
  identity: { idFrom: ["label"] },
  actions: {
    run: { description: "Run a routine.", params: z.object({ name: z.string(), changes: z.boolean().optional() }), consequences: { declaredWhen: "changes" } },
    send: { description: "Send a form.", params: z.object({ name: z.string() }), consequences: "declared" },
    look: { description: "Look at a form.", params: z.object({ name: z.string() }) }
  },
  recording: {},
  guidance: { instructions: "Run routines." }
});
const codeOf = (params: Record<string, unknown>, declared?: unknown, action = "run") => environmentDeclarationRefusal(desk, action, params, declared)?.code;

describe("environmentDeclarationRefusal", () => {
  it("lets a call by unsaid only where its flag is false or is not there", () => {
    expect(codeOf({ changes: false })).toBeUndefined();
    expect(codeOf({})).toBeUndefined();
    expect(codeOf({ changes: undefined })).toBeUndefined();
    expect(codeOf({ changes: true })).toBe("environment.consequences_undeclared");
    expect(codeOf({ changes: true }, [])).toBeUndefined();
    expect(codeOf({}, undefined, "send")).toBe("environment.consequences_undeclared");
    expect(codeOf({}, undefined, "look")).toBeUndefined();
  });

  it("refuses a flag that is none, declared or not", () => {
    for (const changes of ["true", "false", "", "no", 0, 1, null, [], ["false"]]) for (const declared of [undefined, [], ["create_new"]]) {
      expect([changes, codeOf({ changes }, declared)]).toEqual([changes, "environment.invalid_params"]);
    }
  });

  it("takes a flag a run fills in for one that may be true", () => {
    for (const changes of [{ $state: { path: "item.changes" } }, { $input: "changes", test: false }]) {
      expect(codeOf({ changes })).toBe("environment.consequences_undeclared");
      expect(codeOf({ changes }, [])).toBeUndefined();
    }
  });
});
