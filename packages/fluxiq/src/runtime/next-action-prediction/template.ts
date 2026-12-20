import type { JsonObject, JsonValue } from "../../core/index.ts";
import type {
  PredictionActionTemplate,
  PredictionRequiredNode,
  PredictionTemplateResolution
} from "./types.ts";

/** Context passed when parameterizing a raw action call into a portable template. */
export type PredictionParameterizeInput = {
  readonly toolId: string;
  readonly actionId?: string;
  readonly params: JsonObject;
  /** Map from input name to the raw value observed in this call (values matching become `{ $input }`). */
  readonly inputs?: Readonly<Record<string, JsonValue>>;
  /** Map from ephemeral view-local node id to its stable identity digest (becomes `{ $ref }`). */
  readonly nodeIdToIdentityDigest?: ReadonlyMap<string, string>;
  /** Parameter names explicitly marked secret; blocks template creation when present. */
  readonly secretParamNames?: readonly string[];
  /** Optional predicate identifying secret-named parameters. */
  readonly isSecretParamName?: (name: string) => boolean;
};

/** Result of parameterizing a raw action call. */
export type PredictionParameterizeResult =
  | { readonly ok: true; readonly template: PredictionActionTemplate }
  | { readonly ok: false; readonly reason: "secret_bound"; readonly param: string };

/** Context passed when resolving a parameterized template back to concrete call parameters. */
export type PredictionTemplateResolveContext = {
  readonly inputs?: Readonly<Record<string, JsonValue>>;
  readonly resolveRef?: (identityDigest: string) => string | undefined;
  readonly secretParamNames?: readonly string[];
  readonly isSecretParamName?: (name: string) => boolean;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSecretParamKey(
  key: string,
  secretNames: ReadonlySet<string>,
  predicate?: (name: string) => boolean
): boolean {
  return secretNames.has(key) || (predicate ? predicate(key) : false);
}

function hasSecretObjectMarker(record: Record<string, unknown>): boolean {
  return "$secret" in record || record.secret === true;
}

function findSecretParam(
  value: unknown,
  secretNames: ReadonlySet<string>,
  predicate?: (name: string) => boolean
): string | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findSecretParam(item, secretNames, predicate);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (!isPlainRecord(value)) return undefined;
  if (hasSecretObjectMarker(value)) return "$secret";
  for (const [key, entry] of Object.entries(value)) {
    if (isSecretParamKey(key, secretNames, predicate)) return key;
    const hit = findSecretParam(entry, secretNames, predicate);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Returns true when a template carries any parameter or marker declared secret. */
export function hasSecretTemplateParam(
  template: PredictionActionTemplate,
  secretParamNames?: readonly string[],
  isSecretParamName?: (name: string) => boolean
): boolean {
  return findSecretParam(template.params, new Set(secretParamNames ?? []), isSecretParamName) !== undefined;
}

function valuesEqual(left: JsonValue, right: JsonValue): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => valuesEqual(item, right[index] ?? null));
  }
  if (isPlainRecord(left) && isPlainRecord(right)) {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key, index) => key === rightKeys[index] && valuesEqual(left[key] as JsonValue, right[key] as JsonValue));
  }
  return false;
}

function parameterizeValue(
  value: JsonValue,
  inputEntries: readonly (readonly [string, JsonValue])[],
  nodeIds: ReadonlyMap<string, string>,
  secretNames: ReadonlySet<string>,
  isSecretParamName?: (name: string) => boolean
): { readonly ok: true; readonly value: JsonValue } | { readonly ok: false; readonly reason: "secret_bound"; readonly param: string } {
  if (typeof value === "string") {
    const digest = nodeIds.get(value);
    if (digest !== undefined) return { ok: true, value: { $ref: digest } };
  }
  for (const [name, inputValue] of inputEntries) {
    if (valuesEqual(value, inputValue)) return { ok: true, value: { $input: name } };
  }
  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    for (const item of value) {
      const next = parameterizeValue(item, inputEntries, nodeIds, secretNames, isSecretParamName);
      if (!next.ok) return next;
      items.push(next.value);
    }
    return { ok: true, value: items };
  }
  if (isPlainRecord(value)) {
    if (hasSecretObjectMarker(value)) return { ok: false, reason: "secret_bound", param: "$secret" };
    const result: JsonObject = {};
    for (const [key, entry] of Object.entries(value)) {
      if (isSecretParamKey(key, secretNames, isSecretParamName)) return { ok: false, reason: "secret_bound", param: key };
      const next = parameterizeValue(entry as JsonValue, inputEntries, nodeIds, secretNames, isSecretParamName);
      if (!next.ok) return next;
      result[key] = next.value;
    }
    return { ok: true, value: result };
  }
  return { ok: true, value: { $literal: value } };
}

/**
 * Parameterizes a concrete action call into a portable `PredictionActionTemplate`.
 * Refuses calls containing any secret-marked parameter with `{ ok: false, reason: "secret_bound" }`.
 */
export function parameterizePredictionAction(input: PredictionParameterizeInput): PredictionParameterizeResult {
  const secretNames = new Set(input.secretParamNames ?? []);
  const nodeIds = input.nodeIdToIdentityDigest ?? new Map<string, string>();
  const inputEntries = Object.entries(input.inputs ?? {});
  const params: JsonObject = {};
  for (const [key, value] of Object.entries(input.params)) {
    if (isSecretParamKey(key, secretNames, input.isSecretParamName)) {
      return { ok: false, reason: "secret_bound", param: key };
    }
    const next = parameterizeValue(value, inputEntries, nodeIds, secretNames, input.isSecretParamName);
    if (!next.ok) return { ok: false, reason: "secret_bound", param: next.param === "$secret" ? key : next.param };
    params[key] = next.value;
  }
  return {
    ok: true,
    template: {
      toolId: input.toolId,
      ...(input.actionId !== undefined ? { actionId: input.actionId } : {}),
      params
    }
  };
}

function resolveValue(
  value: unknown,
  paramPath: string,
  context: PredictionTemplateResolveContext,
  secretNames: ReadonlySet<string>,
  refs: Set<string>
): { readonly ok: true; readonly value: JsonValue } | Exclude<PredictionTemplateResolution, { readonly ok: true }> {
  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    for (const [index, item] of value.entries()) {
      const resolved = resolveValue(item, `${paramPath}[${String(index)}]`, context, secretNames, refs);
      if (!resolved.ok) return resolved;
      items.push(resolved.value);
    }
    return { ok: true, value: items };
  }
  if (!isPlainRecord(value)) return { ok: true, value: value as JsonValue };
  if (hasSecretObjectMarker(value)) return { ok: false, reason: "secret_bound", param: paramPath };
  const keys = Object.keys(value);
  if ("$input" in value) {
    if (keys.length !== 1 || typeof value.$input !== "string" || value.$input.length === 0) {
      return { ok: false, reason: "invalid_binding", param: paramPath };
    }
    const inputName = value.$input;
    if (isSecretParamKey(inputName, secretNames, context.isSecretParamName)) {
      return { ok: false, reason: "secret_bound", param: inputName };
    }
    if (!context.inputs || !(inputName in context.inputs)) {
      return { ok: false, reason: "missing_input", param: inputName };
    }
    return { ok: true, value: context.inputs[inputName] as JsonValue };
  }
  if ("$ref" in value) {
    if (keys.length !== 1 || typeof value.$ref !== "string" || value.$ref.length === 0) {
      return { ok: false, reason: "invalid_binding", param: paramPath };
    }
    const digest = value.$ref;
    const handle = context.resolveRef?.(digest);
    if (handle === undefined) return { ok: false, reason: "unresolved_ref", param: paramPath };
    refs.add(digest);
    return { ok: true, value: handle };
  }
  if ("$literal" in value) {
    if (keys.length !== 1) return { ok: false, reason: "invalid_binding", param: paramPath };
    const literalSecret = findSecretParam(value.$literal, secretNames, context.isSecretParamName);
    if (literalSecret !== undefined) return { ok: false, reason: "secret_bound", param: literalSecret === "$secret" ? paramPath : literalSecret };
    return { ok: true, value: value.$literal as JsonValue };
  }
  const resolvedObject: JsonObject = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isSecretParamKey(key, secretNames, context.isSecretParamName)) {
      return { ok: false, reason: "secret_bound", param: key };
    }
    const resolved = resolveValue(entry, `${paramPath}.${key}`, context, secretNames, refs);
    if (!resolved.ok) return resolved;
    resolvedObject[key] = resolved.value;
  }
  return { ok: true, value: resolvedObject };
}

/**
 * Resolves `{ $input }`, `{ $ref }`, and `{ $literal }` bindings inside a template.
 * Blocks any parameter marked secret with `{ ok: false, reason: "secret_bound" }`.
 */
export function resolvePredictionTemplate(
  template: PredictionActionTemplate,
  context: PredictionTemplateResolveContext = {}
): PredictionTemplateResolution {
  const secretNames = new Set(context.secretParamNames ?? []);
  const refs = new Set<string>();
  const resolvedParams: JsonObject = {};
  for (const [key, value] of Object.entries(template.params)) {
    if (isSecretParamKey(key, secretNames, context.isSecretParamName)) {
      return { ok: false, reason: "secret_bound", param: key };
    }
    const resolved = resolveValue(value, key, context, secretNames, refs);
    if (!resolved.ok) return resolved;
    resolvedParams[key] = resolved.value;
  }
  return {
    ok: true,
    params: resolvedParams,
    targetIdentityDigests: [...refs].sort()
  };
}

function collectRefs(value: unknown, refs: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, refs);
    return;
  }
  if (!isPlainRecord(value)) return;
  if ("$ref" in value && typeof value.$ref === "string" && value.$ref.length > 0 && Object.keys(value).length === 1) {
    refs.add(value.$ref);
    return;
  }
  if ("$literal" in value && Object.keys(value).length === 1) return;
  for (const entry of Object.values(value)) collectRefs(entry, refs);
}

/** Extracts sorted unique target node identity digests referenced via `{ $ref }` bindings. */
export function extractTemplateTargetDigests(template: PredictionActionTemplate): string[] {
  const refs = new Set<string>();
  collectRefs(template.params, refs);
  return [...refs].sort();
}

/** Builds node preconditions for every `{ $ref }` target digest in a template. */
export function extractTemplateRequiredNodes(template: PredictionActionTemplate): PredictionRequiredNode[] {
  return extractTemplateTargetDigests(template).map((identityDigest) => ({
    identityDigest,
    ...(template.actionId !== undefined ? { action: template.actionId } : {})
  }));
}
