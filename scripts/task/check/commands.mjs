// What a task's pre-merge check runs (`check/command.mjs`): narrow by default, Core's whole
// `pnpm check` only with --full-check.

/** The commands, in order. */
export function checkCommands(full = false) {
  return full
    ? [["pnpm", ["check"]]]
    : [["node", ["scripts/structure-audit.mjs"]], ["node", ["scripts/typecheck-changed.mjs"]]];
}
