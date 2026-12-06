// Standalone saved targets: a step saved inside one record, dialog, or frame
// must never fall onto a contradicting candidate when its original disappears.

import { defineEnvironment, environmentNodeId, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import { describe, expect, it } from "vitest";
import { environmentNodeIdentityRecord, environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentSavedParameters, resolveEnvironmentSavedTargets } from "../index.ts";

const dialogEnvironment = defineEnvironment({
  id: "records-app",
  title: "Records app",
  runtime: "records-app",
  attributes: {
    role: { weight: 10, compare: "loose", showToModel: true, modelFormat: "value" },
    text: { weight: 40, showToModel: true, modelFormat: "quoted" },
    record: { weight: 5, compare: "exact", showToModel: false },
    dialog: { showToModel: false }
  },
  identity: { idFrom: ["role", "text", "dialog"] },
  actions: {
    press: { description: "Press a button.", params: z.object({ target: environmentNodeId() }) }
  },
  guidance: { instructions: "Press a control by its id." }
});

const rules = environmentNodeRules(dialogEnvironment);
const press = dialogEnvironment.actions.press;

function viewWith(...nodes: EnvironmentNode[]): EnvironmentView {
  return { settled: true, nodes };
}

describe("standalone saved target contradiction gate", () => {
  it("refuses a candidate whose exact-compared attribute contradicts the saved target", () => {
    const savedNode: EnvironmentNode = {
      ref: "r-rec-a",
      attributes: { role: "button", text: "Delete", record: "rec-A", dialog: "confirm-a" },
      actions: ["press"]
    };
    const otherRecordNode: EnvironmentNode = {
      ref: "r-rec-b",
      attributes: { role: "button", text: "Delete", record: "rec-B", dialog: "confirm-a" },
      actions: ["press"]
    };
    const saved = environmentSavedParameters(rules, press, { target: "n1" }, { target: savedNode });
    const resolved = resolveEnvironmentSavedTargets(rules, "press", press, viewWith(otherRecordNode), saved);
    expect(resolved).toMatchObject({ ok: false, code: "environment.target_not_found", parameter: "target" });
  });

  it("refuses a candidate whose unscored idFrom attribute contradicts the saved target", () => {
    const savedNode: EnvironmentNode = {
      ref: "r-dlg-a",
      attributes: { role: "button", text: "Confirm", dialog: "dialog-A" },
      actions: ["press"]
    };
    const otherDialogNode: EnvironmentNode = {
      ref: "r-dlg-b",
      attributes: { role: "button", text: "Confirm", dialog: "dialog-B" },
      actions: ["press"]
    };
    const saved = environmentSavedParameters(rules, press, { target: "n1" }, { target: savedNode });
    const resolved = resolveEnvironmentSavedTargets(rules, "press", press, viewWith(otherDialogNode), saved);
    expect(resolved).toMatchObject({ ok: false, code: "environment.target_not_found", parameter: "target" });
  });

  it("picks the non-contradicting matching candidate when both a matching and a contradicting node exist", () => {
    const savedNode: EnvironmentNode = {
      ref: "r-orig",
      attributes: { role: "button", text: "Save", record: "rec-A", dialog: "dlg-A" },
      actions: ["press"]
    };
    const contradicting: EnvironmentNode = {
      ref: "r-wrong",
      attributes: { role: "button", text: "Save", record: "rec-B", dialog: "dlg-A" },
      actions: ["press"]
    };
    const matching: EnvironmentNode = {
      ref: "r-right",
      attributes: { role: "button", text: "Save", record: "rec-A", dialog: "dlg-A" },
      actions: ["press"]
    };
    const saved = environmentSavedParameters(rules, press, { target: "n1" }, { target: savedNode });
    const resolved = resolveEnvironmentSavedTargets(rules, "press", press, viewWith(contradicting, matching), saved);
    expect(resolved).toMatchObject({
      ok: true,
      ref: "r-right",
      parameters: { target: "r-right" },
      nodes: { target: environmentNodeIdentityRecord(rules, matching).attributes }
    });
  });
});
