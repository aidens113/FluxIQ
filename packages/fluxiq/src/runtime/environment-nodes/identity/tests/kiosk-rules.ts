import type { EnvironmentNode, EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../rules/index.ts";

/**
 * A made-up kiosk environment's rules: every comparison kind, some declared and
 * some inferred from the value (`text` and `value` from a string, `area` from a
 * box, `tags` from a list, `traits` from a map, `count` from a number), and two
 * attributes that never count toward matching (`note` with no weight, `hint`
 * with weight 0).
 */
export const KIOSK_RULES: EnvironmentNodeRules = {
  environmentId: "kiosk",
  attributes: {
    handle: { weight: 26, compare: "exact", showToModel: false },
    role: { weight: 10, compare: "loose", showToModel: true, modelFormat: "value" },
    text: { weight: 24, showToModel: true, modelFormat: "quoted" },
    value: { weight: 6, showToModel: true },
    path: { weight: 13, compare: "path", showToModel: false },
    area: { weight: 8, showToModel: false },
    tags: { weight: 5, showToModel: false },
    traits: { weight: 6, showToModel: false },
    count: { weight: 4, showToModel: false },
    note: { showToModel: true },
    hint: { weight: 0, showToModel: false }
  },
  identity: { idFrom: ["handle", "text"] }
};

/** A kiosk node; `row` places it on a 40-unit grid with a matching path. */
export function kioskNode(ref: string, role: string, text: string, row: number, extra: { attributes?: EnvironmentNodeAttributeMap; secret?: readonly string[]; children?: EnvironmentNode[] } = {}): EnvironmentNode {
  return {
    ref,
    ...(extra.secret ? { secret: extra.secret } : {}),
    ...(extra.children ? { children: extra.children } : {}),
    attributes: { role, text, path: `panel/list/row[${String(row)}]/${role}`, area: { x: 20, y: row * 40, width: 100, height: 30 }, ...(extra.attributes ?? {}) }
  };
}
