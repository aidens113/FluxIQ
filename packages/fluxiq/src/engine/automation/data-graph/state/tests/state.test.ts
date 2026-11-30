import { expect, it } from "vitest";
import { declaration } from "../../tests/index.ts";
import { resultDataGraphDigest } from "../../execution/index.ts";
import { parseResultDataGraphStateV1, reviseResultDataGraphState } from "../index.ts";
import { validateResultDataGraphV1 } from "../../index.ts";

it("keeps monotonic revisions across clear/recreate and refuses stale expected revisions", () => {
  const value = declaration();
  const first = reviseResultDataGraphState({ current: undefined, expectedRevision: 0, value });
  if (!first.ok) throw new Error("first edit failed");
  const cleared = reviseResultDataGraphState({ current: first.value, expectedRevision: 1, value: null });
  if (!cleared.ok) throw new Error("clear failed");
  expect(cleared.value).toMatchObject({ revision: 2, value: null, digest: resultDataGraphDigest(null) });
  expect(parseResultDataGraphStateV1(cleared.value)).toEqual({ ok: true, value: cleared.value });
  const recreated = reviseResultDataGraphState({ current: cleared.value, expectedRevision: 2, value });
  if (!recreated.ok) throw new Error("recreate failed");
  expect(recreated.value.revision).toBe(3);
  expect(recreated.value.digest).toBe(first.value.digest);
  expect(reviseResultDataGraphState({ current: recreated.value, expectedRevision: 1, value: null })).toMatchObject({ ok: false, issues: [{ code: "data_graph.revision_conflict" }] });
});

it("rejects state corruption/overflow and hashes canonical declarations without source data", () => {
  const value = declaration();
  expect(resultDataGraphDigest({ ...value, graph: { edges: value.graph.edges, nodes: value.graph.nodes, flowId: value.graph.flowId } })).toBe(resultDataGraphDigest(value));
  const current = { version: 1 as const, revision: Number.MAX_SAFE_INTEGER, digest: resultDataGraphDigest(value), value };
  expect(reviseResultDataGraphState({ current, expectedRevision: current.revision, value: null })).toMatchObject({ ok: false, issues: [{ code: "data_graph.revision_exhausted" }] });
  expect(parseResultDataGraphStateV1({ ...current, digest: "forged" }).ok).toBe(false);
  expect(parseResultDataGraphStateV1({ ...current, revision: 0 }).ok).toBe(false);
});

it("rejects forbidden/invalid graphs on edit and digest-valid load without changing previous held state", () => {
  const held = reviseResultDataGraphState({ current: undefined, expectedRevision: 0, value: declaration() });
  if (!held.ok) throw new Error("Initial state failed");
  const before = JSON.stringify(held.value);
  const forbidden = declaration();
  forbidden.graph.nodes[1]!.definitionId = "builtin.policy.action";
  const invalid = declaration([{ id: "limited", kind: "limit", count: -1 }]);
  for (const value of [forbidden, invalid]) {
    expect(validateResultDataGraphV1(value).ok).toBe(false);
    expect(reviseResultDataGraphState({ current: held.value, expectedRevision: 1, value }).ok).toBe(false);
    expect(parseResultDataGraphStateV1({ version: 1, revision: 2, digest: resultDataGraphDigest(value), value }).ok).toBe(false);
    expect(JSON.stringify(held.value)).toBe(before);
  }
});

it("issues deeply immutable graph/state snapshots without retaining caller evidence aliases", () => {
  const input = declaration([{ id: "limited", kind: "limit", count: 1 }]);
  const valid = validateResultDataGraphV1(input);
  const revised = reviseResultDataGraphState({ current: undefined, expectedRevision: 0, value: input });
  if (!valid.ok || !revised.ok || !revised.value.value) throw new Error("Valid graph failed");
  input.graph.nodes[2]!.parameterValues = { step: { id: "limited", kind: "limit", count: 2 } };
  expect(resultDataGraphDigest(valid.value)).toBe(revised.value.digest);
  const node = revised.value.value.graph.nodes[2]!;
  expect(() => { node.parameterValues = {}; }).toThrow();
  expect(() => { revised.value.revision = 100; }).toThrow();
  const loaded = parseResultDataGraphStateV1(revised.value);
  if (!loaded.ok || !loaded.value.value) throw new Error("State load failed");
  expect(Object.isFrozen(loaded.value)).toBe(true);
  expect(Object.isFrozen(loaded.value.value.graph.nodes[2]?.parameterValues?.step)).toBe(true);
});
