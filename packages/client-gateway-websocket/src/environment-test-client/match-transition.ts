import type { JsonObject } from "@fluxiq/contracts/core";
import type { TestEnvironmentTransition } from "./types.ts";

/** The first rule that fits this action done on this screen, or nothing. */
export function matchTransition(rules: readonly TestEnvironmentTransition[], done: { action: string; screen: string; refs: Record<string, string>; params: JsonObject }): TestEnvironmentTransition | undefined {
  const refs = Object.values(done.refs);
  return rules.find((rule) => {
    if (rule.action !== done.action) return false;
    if (rule.from !== undefined && rule.from !== done.screen) return false;
    if (rule.target !== undefined && !refs.includes(rule.target)) return false;
    return Object.entries(rule.params ?? {}).every(([name, value]) => JSON.stringify(done.params[name]) === JSON.stringify(value));
  });
}
