import type { JsonValue } from "../../../../../core/index.ts";

type Container = JsonValue[] | { [key: string]: JsonValue };

/**
 * `value` with no default on any state binding to a secret input (`{"$state":{"path":<secret>}}`). The
 * attempt saves such a binding with none (`../../answer-first/flow-run/without-secret-defaults.ts`); an export
 * checks again, so even a Flow saved before secrets were declared, or by another path, never hands one
 * out. A copy only where something was dropped. Every level is checked, however deep, on a stack of its own
 * (t1131 finding 16): this is a guard on what leaves, so it never stops short of the document's end.
 */
export function fluxNodeWithoutSecretDefaults(value: JsonValue, secretNames: readonly string[]): JsonValue {
  if (!secretNames.length) return value;
  const secrets = new Set(secretNames);
  const whole = bare(value, secrets);
  if (whole !== undefined) return whole;
  if (!isContainer(value)) return value;
  let changed = false;
  const root: Container = Array.isArray(value) ? [] : {};
  const pending: [Container, Container][] = [[value, root]];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const [from, into] = at;
    for (const [key, item] of Array.isArray(from) ? from.entries() : Object.entries(from)) {
      const set = (made: JsonValue): void => { (into as Record<string | number, JsonValue>)[key] = made; };
      const dropped = bare(item, secrets);
      if (dropped !== undefined) {
        changed = true;
        set(dropped);
      } else if (isContainer(item)) {
        const shell: Container = Array.isArray(item) ? [] : {};
        set(shell);
        pending.push([item, shell]);
      } else {
        set(item);
      }
    }
  }
  return changed ? root : value;
}

function isContainer(value: JsonValue): value is Container {
  return value !== null && typeof value === "object";
}

/** The binding without its default where `value` is a state binding to a secret that holds one; otherwise nothing. */
function bare(value: JsonValue, secrets: ReadonlySet<string>): JsonValue | undefined {
  if (!isContainer(value) || Array.isArray(value)) return undefined;
  const state = value["$state"];
  if (state && typeof state === "object" && !Array.isArray(state) && typeof state["path"] === "string" && secrets.has(state["path"]) && "fallback" in state) {
    const { fallback: _dropped, ...kept } = state;
    return { ...value, $state: kept };
  }
  return undefined;
}
