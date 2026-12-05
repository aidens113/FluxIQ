import { deepFold } from "@fluxiq/contracts/json";
import { ClientGatewayTraceMemoryStore, type ClientGatewayTraceEvent, type ClientGatewayTraceRedaction } from "../../../../client-gateway/index.ts";
import type { AutomationStudioGatewayTraceSource } from "../attempt-recording/index.ts";
import { AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT } from "./marker.ts";

/** What stands for a secret no binding gives back (`../payload-screen.ts`): a leaf still holding it stays withheld. */
const UNBOUND = "[withheld: secret]";

/**
 * A closed trace read by a run that has secret inputs of its own: a copy, in a memory store of its own, in which each
 * binding to a secret input (`./marker.ts`) holds the value this run gives that input. So a Flow run on its recordings
 * sends what this run would send, and the recording answers it as it answered the run that made it, whatever that
 * run's value was. A leaf every binding of which was given back, and nothing else withheld, is no longer declared
 * withheld; a binding to an input this run does not have stays a binding, and its leaf stays withheld.
 *
 * The copy lives only as long as its reader holds it, and is never written anywhere: it is what lets the values be
 * given back at all, since a stored trace never holds one. With no secrets, or no binding in the trace, `source`
 * itself.
 */
export async function automationStudioGatewayTraceSecretInputsBound(source: AutomationStudioGatewayTraceSource, secrets: Readonly<Record<string, string>> | undefined): Promise<AutomationStudioGatewayTraceSource> {
  const known = new Map(Object.entries(secrets ?? {}).filter(([, text]) => typeof text === "string" && text !== ""));
  if (known.size === 0) return source;
  const { store, traceId } = source;
  const manifest = await store.readManifest(traceId);
  if (manifest === undefined) return source;
  const events = await store.readEventRange(traceId, 1, Number.MAX_SAFE_INTEGER);
  const value = (name: string): string | undefined => known.get(name);
  const rebound = events.map((event) => boundEvent(event, value));
  const context = bound(manifest.context.value, value).value;
  if (rebound.every((event, at) => event === events[at]) && context === manifest.context.value) return source;
  const into = new ClientGatewayTraceMemoryStore();
  for (const artifact of await store.listArtifacts(traceId)) {
    const bytes = await store.readArtifact(traceId, artifact.id);
    if (bytes !== undefined) await into.writeArtifact(traceId, artifact.id, bytes);
  }
  if (rebound.length > 0) await into.appendEvents(traceId, rebound);
  await into.writeManifest({ ...manifest, context: { ...manifest.context, value: context } });
  return { store: into, traceId };
}

/** An event with its bindings given back, and the redactions of the leaves now whole dropped; itself when it holds none. */
function boundEvent(event: ClientGatewayTraceEvent, value: (name: string) => string | undefined): ClientGatewayTraceEvent {
  if (event.payload.encoding !== "json" || event.redactions.length === 0) return event;
  const { value: payload, whole } = bound(event.payload.value, value);
  if (payload === event.payload.value) return event;
  const redactions = event.redactions.filter((redaction: ClientGatewayTraceRedaction) => !whole.has(redaction.path));
  return { ...event, payload: { encoding: "json", value: payload as typeof event.payload.value }, redactions };
}

type At = { value: unknown; path: string };

/**
 * `whole` names each JSON pointer, in the trace as stored, where a binding was given back and nothing withheld is left:
 * neither in the leaf there nor in the key that names it, both of which a redaction at that pointer may stand for.
 */
function bound<T>(whole: T, value: (name: string) => string | undefined): { value: T; whole: Set<string> } {
  const given = new Set<string>();
  const held = new Set<string>();
  const text = (said: string, path: string): string => {
    const out = AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT.bound(said, value);
    if (AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT.holdsBinding(out) || out.includes(UNBOUND)) held.add(path);
    else if (out !== said) given.add(path);
    return out;
  };
  const result = deepFold<At, unknown>({ value: whole, path: "" }, ({ value: item, path }) => {
    if (typeof item === "string") return { result: text(item, path) };
    if (item === null || typeof item !== "object") return { result: item };
    if (Array.isArray(item)) {
      const inner = Array.from(item, (each: unknown, index): At => ({ value: each, path: `${path}/${index}` }));
      return { inner, close: (items) => (items.some((each, index) => each !== inner[index]!.value) ? items : item) };
    }
    const entries = Object.entries(item);
    const paths = entries.map(([key]) => `${path}/${pointerToken(key)}`);
    const keys = entries.map(([key], at) => text(key, paths[at]!));
    return {
      inner: entries.map(([, each], at): At => ({ value: each, path: paths[at]! })),
      close: (fields) => {
        const changed = entries.some(([key, each], at) => keys[at] !== key || fields[at] !== each);
        // fromEntries defines own data properties, so a "__proto__" key stays a key.
        return changed ? Object.fromEntries(keys.map((key, at) => [key, fields[at]])) : item;
      }
    };
  });
  return { value: result as T, whole: new Set([...given].filter((path) => !held.has(path))) };
}

/** RFC 6901: `~` and `/` escaped in one reference token. */
function pointerToken(key: string): string {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}
