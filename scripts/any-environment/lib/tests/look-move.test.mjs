// The simulated model's look at an act that may already have happened (`../decisions.mjs`, t1142): it reads where the
// act's effect would show, from the request as a model reads it. Core shows a call's view once, in its current view, and
// leaves a reference to it in the call's answer, so the look's view is read there while it is the newest, and a later
// step's call says it showed the effect in every request after. A garden's sprinkler, which is none of the worlds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { complete, follow, step } from "../decisions.mjs";

const FIELDS = ["at", "kind", "toolId", "actionId", "callId", "code", "changed", "detail", "sameAs"];
const reference = (callId) => ({ "core.view_reference": { callId, group: "top" } });
const sprinkler = (value) => `[ns1] kind="switch" "Sprinkler" value="${value}" · switch`;

/** A request whose history is the given rows, each `[kind, toolId, callId, code, value]`, and whose current view is the newest view. */
function request(rows, current) {
  const evidence = rows.map(([, toolId, callId, , value]) => ({ callId, toolId, value }));
  evidence.push({ callId: "core.current_view", toolId: "core.current_view", value: { groups: [{ group: "top", callId: current.callId, value: { view: current.view } }] } });
  evidence.push({ callId: "core.evidence_history", toolId: "core.evidence_history", value: { fields: FIELDS, rows: rows.map(([kind, toolId, callId, code], at) => [at, kind, toolId, null, callId, code, "no"]) } });
  return { context: { evidenceLoop: { evidence } } };
}

const unknown = ["call_refused", "core.run_node", "on", "attempt.act_effect_unknown", { ok: false, code: "attempt.act_effect_unknown" }];
const described = ["call", "core.describe_nodes", "on.look0", "ok", { ok: true }];
const read = ["call", "core.run_node", "on.look1", "garden.schedule.done", { view: reference("on.look1"), settled: true }];
const plan = [
  step("on", (id) => ({ decided: id }), (id) => ({ looked: id }), (view) => /"Sprinkler" value="on"/u.test(view)),
  step("water", (id) => ({ decided: id }))
];

test("an act the look shows done is counted done, the look's view read from the current view", () => {
  const asked = request([unknown, described, read], { callId: "on.look1", view: sprinkler("on") });
  assert.deepEqual(follow(asked, plan, "Watered."), { decided: "water" });
});

test("it stays counted done in a later request, where a newer view has taken the look's place", () => {
  const water = ["call", "core.run_node", "water", "garden.water.done", { view: reference("water"), settled: true }];
  const asked = request([unknown, described, read, water], { callId: "water", view: sprinkler("off") });
  assert.deepEqual(follow(asked, plan, "Watered."), complete("Watered."));
});

test("an act the look does not show is not made again, and the answer says so", () => {
  const asked = request([unknown, described, read], { callId: "on.look1", view: sprinkler("off") });
  assert.deepEqual(follow(asked, plan, "Watered."), complete("What on does may already have happened and does not show, so it was not made again."));
});
