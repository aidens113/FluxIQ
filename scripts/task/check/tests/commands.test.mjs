import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCommands } from "../commands.mjs";
import { checkText } from "../text.mjs";

test("a task's check is narrow unless the full check is asked for", () => {
  assert.deepEqual(checkCommands(), [["node", ["scripts/structure-audit.mjs"]], ["node", ["scripts/typecheck-changed.mjs"]]]);
  assert.equal(checkText(), "node scripts/structure-audit.mjs && node scripts/typecheck-changed.mjs");
  assert.deepEqual(checkCommands(true), [["pnpm", ["check"]]]);
  assert.equal(checkText(true), "pnpm check");
});
