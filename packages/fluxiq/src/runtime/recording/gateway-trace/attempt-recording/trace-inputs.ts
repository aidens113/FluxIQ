// Non-secret Flow inputs carried on an attempt's recording and trace manifest (t1142).
//
// Secret inputs stay out of stored recordings and trace manifests (../../run-secrets/,
// ../secret-inputs/): any key matching an active run secret, any value containing a run secret
// or credential shape (../payload-screen.ts), and any withholding or binding marker is dropped
// rather than stored with a placeholder, so restored inputs can never persist a secret in clear or
// overwrite the live run's in-memory secrets when replayed (engine/automation/graph-run.ts).

import type { ClientGatewayTraceContext, ClientGatewayTraceJsonValue, ClientGatewayTraceManifest } from "../../../../client-gateway/index.ts";
import type { JsonValue } from "../../../../core/index.ts";
import { FLUXIQ_RUNTIME_WITHHELD_VALUE } from "../../../contracts.ts";
import { automationStudioRunSecrets, automationStudioWithoutRunSecrets } from "../../../run-secrets/index.ts";
import { screenAutomationStudioGatewayTracePayload } from "../payload-screen.ts";
import { AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT, AutomationStudioGatewayTraceSecretInputs } from "../secret-inputs/index.ts";

const CONTEXT_FIELD = "recordingInputs";
const SECRET_MARKER = "[withheld: secret]";

export const AutomationStudioGatewayTraceRecordingInputs = Object.freeze({
  /** Returns a deep-frozen copy of `inputs` holding only safe, JSON-serializable, non-secret entries, or `undefined` when none remain. */
  nonSecret(inputs: unknown): Readonly<Record<string, ClientGatewayTraceJsonValue>> | undefined {
    if (!isPlainRecord(inputs)) return undefined;
    const secrets = automationStudioRunSecrets();
    const secretList = new AutomationStudioGatewayTraceSecretInputs().list();
    const clean: Record<string, ClientGatewayTraceJsonValue> = {};
    for (const [key, raw] of Object.entries(inputs)) {
      if (isRunSecretKey(secrets, key)) continue;
      if (raw === undefined || typeof raw === "function" || typeof raw === "symbol") continue;
      const parsed = serializedJson(raw);
      if (!parsed.ok) continue;
      if (containsMarker(key) || containsMarker(parsed.value)) continue;
      const probe = defineOwn({}, key, parsed.value);
      if (automationStudioWithoutRunSecrets(probe) !== probe) continue;
      if (screenAutomationStudioGatewayTracePayload({ encoding: "json", value: probe }, secretList).redactions.length > 0) continue;
      defineOwn(clean, key, freezeJson(parsed.value));
    }
    return Object.keys(clean).length === 0 ? undefined : Object.freeze(clean);
  },

  /** Returns a JSON-cloned copy of `inputs` with active run-secret keys, secret values, and withholding markers removed, or `undefined` when empty. */
  withoutRunSecrets(inputs: unknown): Record<string, JsonValue> | undefined {
    if (!isPlainRecord(inputs)) return undefined;
    const secrets = automationStudioRunSecrets();
    const clean: Record<string, JsonValue> = {};
    for (const [key, raw] of Object.entries(inputs)) {
      if (isRunSecretKey(secrets, key)) continue;
      if (raw === undefined || typeof raw === "function" || typeof raw === "symbol") continue;
      const parsed = serializedJson(raw);
      if (!parsed.ok) continue;
      if (containsMarker(key) || containsMarker(parsed.value)) continue;
      const probe = defineOwn({}, key, parsed.value);
      if (automationStudioWithoutRunSecrets(probe) !== probe) continue;
      defineOwn(clean, key, parsed.value);
    }
    return Object.keys(clean).length === 0 ? undefined : clean;
  },

  /** Returns `context` carrying sanitized non-secret `inputs`, or `context` unchanged when none remain. */
  withContext(context: ClientGatewayTraceContext, inputs: unknown): ClientGatewayTraceContext {
    const clean = AutomationStudioGatewayTraceRecordingInputs.nonSecret(inputs);
    if (clean === undefined) return context;
    const nextValue = isPlainRecord(context.value)
      ? freezeJson(withField(context.value, CONTEXT_FIELD, clean))
      : freezeJson(defineOwn(defineOwn({}, "value", context.value), CONTEXT_FIELD, clean));
    return Object.freeze({ ...context, value: nextValue });
  },

  /** Reads non-secret recording inputs from `manifest.context`, re-screened against the current run's secrets. */
  fromManifest(manifest: Pick<ClientGatewayTraceManifest, "context"> | undefined): Readonly<Record<string, ClientGatewayTraceJsonValue>> | undefined {
    const value = manifest?.context.value;
    if (!isPlainRecord(value) || !Object.prototype.hasOwnProperty.call(value, CONTEXT_FIELD)) return undefined;
    return AutomationStudioGatewayTraceRecordingInputs.nonSecret(value[CONTEXT_FIELD]);
  }
});

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isRunSecretKey(secrets: Readonly<Record<string, string>> | undefined, key: string): boolean {
  return secrets !== undefined && Object.prototype.hasOwnProperty.call(secrets, key);
}

function serializedJson(value: unknown): { ok: true; value: JsonValue } | { ok: false } {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return { ok: false };
    return { ok: true, value: JSON.parse(serialized) as JsonValue };
  } catch {
    return { ok: false };
  }
}

function containsMarker(value: unknown, seen: Set<object> = new Set()): boolean {
  if (typeof value === "string") {
    return value.includes(FLUXIQ_RUNTIME_WITHHELD_VALUE)
      || value.includes(SECRET_MARKER)
      || AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT.holdsBinding(value);
  }
  if (typeof value !== "object" || value === null || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (containsMarker(item, seen)) return true;
    }
    return false;
  }
  if (!isPlainRecord(value)) return false;
  for (const [key, entry] of Object.entries(value)) {
    if (containsMarker(key, seen) || containsMarker(entry, seen)) return true;
  }
  return false;
}

function defineOwn<T extends Record<string, unknown>>(target: T, key: string, value: unknown): T {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: false });
  return target;
}

function withField(record: Readonly<Record<string, unknown>>, field: string, value: ClientGatewayTraceJsonValue): Record<string, ClientGatewayTraceJsonValue> {
  const next: Record<string, ClientGatewayTraceJsonValue> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (key !== field) defineOwn(next, key, entry);
  }
  return defineOwn(next, field, value);
}

function freezeJson<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => freezeJson(item))) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    defineOwn(out, key, freezeJson(entry));
  }
  return Object.freeze(out) as T;
}
