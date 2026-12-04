import { environmentHeldValues, isEnvironmentNodeReference, type Environment, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";

/**
 * What a client's own text is screened against before a model may read it:
 * every value in `seen` (the views a call saw, checked or not, and the answers'
 * payloads) that the model is not shown. That is every `ref`, every value of an
 * attribute the node marks secret, and every value of an attribute the
 * environment does not show; a value the model is shown elsewhere under the same
 * spelling (a shown attribute's value, a view's context, or a word the
 * environment itself gives the model: its title, its words, an action's name) is
 * not held, since it tells the model nothing it cannot already read. A secret
 * and a ref are held whatever else is shown.
 *
 * Only `seen` is read: the values of another session or an earlier call hold
 * nothing here, and nothing is kept from one call to the next. No key name is
 * relied on beyond a node's own `ref`, `attributes`, `secret` and `actions` and a
 * view's `nodes` and `context`, and every other key is walked, so a node nested
 * anywhere, however deep, counts.
 */
export function environmentClientHeldValues(environment: Environment, seen: readonly unknown[]): EnvironmentHeldValues {
  const always: string[] = [];
  const hidden: string[] = [];
  const shown = new Set<string>([environment.title, ...Object.values(environment.words), ...Object.keys(environment.actions)].flatMap((word) => (typeof word === "string" ? [spelling(word)] : [])));
  const show = (text: string): unknown => shown.add(spelling(text));
  const visited = new WeakSet<object>();
  const left: unknown[] = [...seen];
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value !== "object" || value === null || visited.has(value)) continue;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) left.push(item);
      continue;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.ref === "string") always.push(record.ref);
    if (isRecord(record.attributes)) {
      // A `secret` that is neither a list nor one name hides every value of its node, as the client helper reads it.
      const unreadable = record.secret !== undefined && !Array.isArray(record.secret) && typeof record.secret !== "string";
      const secret = new Set<unknown>(Array.isArray(record.secret) ? record.secret : [record.secret]);
      for (const [name, attribute] of Object.entries(record.attributes)) {
        const declared = Object.hasOwn(environment.attributes, name) ? environment.attributes[name] : undefined;
        const texts = textsIn(attribute);
        if (unreadable || secret.has(name)) for (const text of texts) always.push(text);
        else if (declared?.showToModel === true && !isEnvironmentNodeReference(declared)) texts.forEach(show);
        else for (const text of texts) hidden.push(text);
      }
    }
    if (Array.isArray(record.actions)) for (const name of record.actions) if (typeof name === "string") show(name);
    if (Array.isArray(record.nodes) && isRecord(record.context)) for (const [name, said] of Object.entries(record.context)) [name, ...textsIn(said)].forEach(show);
    for (const [key, nested] of Object.entries(record)) if (key !== "attributes" && key !== "ref") left.push(nested);
  }
  return environmentHeldValues([...always, ...new Set(hidden.filter((text) => !shown.has(spelling(text))))]);
}

/** Every string and finite number inside an attribute value, as text; a flag says one bit and is left out. */
function textsIn(attribute: unknown): string[] {
  const texts: string[] = [];
  const left: unknown[] = [attribute];
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value === "string") texts.push(value);
    else if (typeof value === "number" && Number.isFinite(value)) texts.push(String(value));
    else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) left.push(item);
  }
  return texts;
}

/** One spelling as the screen compares it: normalised, lower-cased, trimmed. */
function spelling(text: string): string {
  return text.normalize("NFKC").toLowerCase().trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
