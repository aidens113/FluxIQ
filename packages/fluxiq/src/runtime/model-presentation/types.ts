import type { JsonValue } from "../../core/index.ts";

/**
 * Host-minted object identities. The owner names one project/task/invocation;
 * the host mints a new generation object whenever the graph, its sources or its
 * inputs change. Identity, never a string, is what grants access.
 */
export type ModelPresentationAuthority = { readonly owner: object; readonly generation: object };

/** Complete processed JSON the host already holds. Every container must be frozen; the presenter keeps the reference, never a copy. */
export type ModelPresentationSubject =
  | { readonly kind: "records"; readonly records: readonly JsonValue[] }
  | { readonly kind: "value"; readonly value: JsonValue };

export type ModelPresentationMode = "structure" | "records" | "json";

/** What a model may ask for: an issued handle, a view mode, an RFC 6901 pointer and an issued cursor. */
export type ModelPresentationRequest = { handle: string; mode?: ModelPresentationMode; pointer?: string; cursor?: string };

/** Host-owned allowance for one encoded response, in estimated tokens. Never reaches computation, selection, storage or publication. */
export type ModelPresentationBudget = { allowanceTokens: number };

export type ModelPresentationNodeType = "object" | "array" | "string" | "number" | "boolean" | "null";

/** A node's JSON type, its member count (objects and arrays) and its canonical UTF-8 size. */
export type ModelPresentationNode = { type: ModelPresentationNodeType; count?: number; canonicalBytes: number };

/** The shown range: records or children by index, or canonical UTF-8 bytes of the node at the pointer. */
export type ModelPresentationCoverage = { unit: "records" | "children" | "bytes"; startIndex: number; endIndexExclusive: number; total: number };

/** Every token figure is `ceil(UTF-8 bytes / 3)` of the encoded text: an estimate, not a tokenizer count. */
export type ModelPresentationEstimate = { method: "utf8-bytes/3"; estimated: true };

export type ModelPresentationRefusal =
  | "request_invalid"
  | "allowance_invalid"
  | "unknown_handle"
  | "unknown_cursor"
  | "restarted"
  | "foreign_owner"
  | "stale_generation"
  | "cursor_mismatch"
  | "pointer_invalid"
  | "pointer_missing"
  | "mode_not_applicable"
  | "subject_mutable"
  | "subject_unreadable"
  | "cancelled";

/**
 * `text` is the exact response for the model. `encodedBytes` and
 * `estimatedTokens` hold only when it is sent verbatim; `asStringBytes` is its
 * size once embedded as a JSON string literal.
 */
type Encoded = { text: string; encodedBytes: number; asStringBytes: number; estimatedTokens: number; estimate: ModelPresentationEstimate };
type Viewed = { allowanceTokens: number; kind: "records" | "value"; mode: ModelPresentationMode; pointer: string; node: ModelPresentationNode };

/** A view that fits the allowance. A preview is never evidence about values it does not show. */
export type ModelPresentationShown = Encoded & Viewed & { status: "shown"; coverage: ModelPresentationCoverage; complete: boolean; next: string | null };
/** Not even the smallest step fits: metadata only, never a claim of fit or of empty data. The request stays valid for a larger allowance. */
export type ModelPresentationOverflow = Encoded & Viewed & { status: "overflow"; minimumEstimatedTokens: number; complete: false; next: null };
/** A refusal names its reason only; no value or failure text reaches it. */
export type ModelPresentationRefused = Encoded & { status: "refused"; reason: ModelPresentationRefusal };
export type ModelPresentationResult = ModelPresentationShown | ModelPresentationOverflow | ModelPresentationRefused;

export type ModelJsonPresenter = {
  /** Host only: keep a reference to a complete subject under this authority and return its opaque handle. */
  retain(authority: ModelPresentationAuthority, subject: ModelPresentationSubject): { handle: string };
  /** A first view (handle, mode, pointer) or a continuation (cursor). */
  present(authority: ModelPresentationAuthority, request: ModelPresentationRequest, budget: ModelPresentationBudget, signal?: AbortSignal): Promise<ModelPresentationResult>;
  /** Host only: forget every handle and cursor of an owner. */
  release(owner: object): void;
};
