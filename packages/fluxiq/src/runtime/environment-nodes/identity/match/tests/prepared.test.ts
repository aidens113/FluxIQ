// Identity matching over a view of ten thousand nodes, deep or wide: the one node is found, two alike are refused, and
// the candidate index ids keep through (`../../ids/continuity.ts`) reaches it among them.
import { describe, expect, it } from "vitest";
import type { EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../../defaults.ts";
import { prepareEnvironmentNodeIdentity } from "../../score/index.ts";
import { KIOSK_RULES } from "../../tests/kiosk-rules.ts";
import { deepEnvironmentView } from "../../../tests/deep-view.ts";
import { environmentViewNodes } from "../../ids/index.ts";
import { EnvironmentNodeCandidateIndex, matchPreparedEnvironmentNode } from "../index.ts";

const ticket = (at: number): Record<string, EnvironmentNodeAttributeValue> => ({ role: "row", text: `Ticket ${at}`, handle: `h${at}`, path: `panel/list/row[${String(at)}]`, area: { x: 0, y: at * 30, width: 300, height: 28 } });
const SAME_NODE_AT = KIOSK_RULES.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt;

describe("matchPreparedEnvironmentNode over many nodes", () => {
  it.each<[string, ReturnType<typeof deepEnvironmentView>]>([
    ["ten thousand deep", deepEnvironmentView(10_000, (level) => ({ ref: `d${level}`, attributes: ticket(level) }))],
    ["ten thousand wide", { settled: true, nodes: Array.from({ length: 10_000 }, (_, at) => ({ ref: `w${at}`, attributes: ticket(at) })) }]
  ])("finds the one node, and refuses two alike: %s", (_name, view) => {
    const pool = environmentViewNodes(view).map((node) => prepareEnvironmentNodeIdentity(KIOSK_RULES, node));
    expect(pool).toHaveLength(10_000);
    const saved = prepareEnvironmentNodeIdentity(KIOSK_RULES, { attributes: ticket(7_777) });
    expect(matchPreparedEnvironmentNode(KIOSK_RULES, saved, pool)).toMatchObject({ status: "matched", index: 7_777 });
    expect(matchPreparedEnvironmentNode(KIOSK_RULES, saved, pool.filter((_, at) => at !== 7_777)).status).not.toBe("matched");
    expect(matchPreparedEnvironmentNode(KIOSK_RULES, saved, [...pool, pool[7_777]!])).toMatchObject({ status: "ambiguous", indexes: [7_777, 10_000] });
    const reached = [...new EnvironmentNodeCandidateIndex(KIOSK_RULES, pool).reachable(saved, SAME_NODE_AT)].flatMap(({ positions }) => positions);
    expect(reached).toContain(7_777);
  });
});
