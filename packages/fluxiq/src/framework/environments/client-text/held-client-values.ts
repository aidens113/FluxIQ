import { environmentHeldValues, isEnvironmentNodeReference, type Environment, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";

/**
 * What a client's own text is screened against before a model may read it:
 * every value in `seen` (the views a call saw, checked or not, and the answers'
 * payloads) that the model is not shown. That is every `ref`, every value of an
 * attribute the node marks secret, and every value of an attribute the
 * environment does not show; a value the model is shown elsewhere under the same
 * spelling (a shown attribute's value, or an action's name) is not held, since
 * it tells the model nothing it cannot already read. No key name is relied on
 * beyond a node's own `ref`, `attributes`, `secret` and `actions`, and every
 * other key is walked, so a node nested anywhere counts.
 */
export function environmentClientHeldValues(environment: Environment, seen: readonly unknown[]): EnvironmentHeldValues {
  const always: unknown[] = [];
  const hidden: unknown[] = [];
  const shown = new Set<string>(Object.keys(environment.actions).map(spelling));
  const visited = new WeakSet<object>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.ref === "string") always.push(record.ref);
    if (isRecord(record.attributes)) {
      // A `secret` that is neither a list nor one name hides every value of its node, as the client helper reads it.
      const unreadable = record.secret !== undefined && !Array.isArray(record.secret) && typeof record.secret !== "string";
      const secret: unknown[] = Array.isArray(record.secret) ? record.secret : typeof record.secret === "string" ? [record.secret] : [];
      for (const [name, attribute] of Object.entries(record.attributes)) {
        if (unreadable || secret.includes(name)) always.push(attribute);
        else if (environment.attributes[name]?.showToModel === true && !isEnvironmentNodeReference(environment.attributes[name])) collect(attribute, (text) => shown.add(spelling(text)));
        else hidden.push(attribute);
      }
    }
    if (Array.isArray(record.actions)) for (const name of record.actions) if (typeof name === "string") shown.add(spelling(name));
    for (const [key, nested] of Object.entries(record)) if (key !== "attributes" && key !== "ref") visit(nested);
  };
  for (const source of seen) visit(source);
  const unshown: string[] = [];
  for (const value of hidden) collect(value, (text) => {
    if (!shown.has(spelling(text))) unshown.push(text);
  });
  return environmentHeldValues([...always, ...unshown]);
}

/** Every string and finite number inside an attribute value, as text; a flag says one bit and is left out. */
function collect(value: unknown, into: (text: string) => void): void {
  if (typeof value === "string") into(value);
  else if (typeof value === "number" && Number.isFinite(value)) into(String(value));
  else if (Array.isArray(value)) for (const item of value) collect(item, into);
  else if (isRecord(value)) for (const item of Object.values(value)) collect(item, into);
}

/** One spelling as the screen compares it: normalised, lower-cased, trimmed. */
function spelling(text: string): string {
  return text.normalize("NFKC").toLowerCase().trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
