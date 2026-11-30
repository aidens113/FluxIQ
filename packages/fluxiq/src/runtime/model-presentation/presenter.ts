import { modelPresentationBudget } from "./budget.ts";
import { modelPresentationEnvelope, type ModelPresentationHead } from "./envelope.ts";
import { createModelPresentationLedger } from "./ledger/index.ts";
import { modelPresentationJsonPage, modelPresentationRecordsPage, modelPresentationStructurePage, type ModelPresentationPage, type ModelPresentationPageInput, type ModelPresentationPosition } from "./modes/index.ts";
import { createModelPresentationPace, MODEL_PRESENTATION_CANCELLED } from "./pace.ts";
import { resolveModelPresentationPointer } from "./pointer.ts";
import { createModelPresentationSizes } from "./sizes.ts";
import type { ModelJsonPresenter, ModelPresentationAuthority, ModelPresentationMode, ModelPresentationNode, ModelPresentationRefusal, ModelPresentationRefused, ModelPresentationRequest, ModelPresentationResult, ModelPresentationSubject } from "./types.ts";

type HandleRecord = { kind: "records" | "value"; root: unknown };
type CursorRecord = { handle: string; mode: ModelPresentationMode; pointer: string; node: ModelPresentationNode; startIndex: number; position: ModelPresentationPosition };
type Parsed = { handle: string; mode: ModelPresentationMode | undefined; pointer: string | undefined; cursor: string | undefined };

const MODES = new Set<unknown>(["structure", "records", "json"]);
const PAGES: Record<ModelPresentationMode, (input: ModelPresentationPageInput) => Promise<ModelPresentationPage>> = { json: modelPresentationJsonPage, records: modelPresentationRecordsPage, structure: modelPresentationStructurePage };
const ESTIMATE = Object.freeze({ method: modelPresentationBudget.method, estimated: true as const });

function authorityOk(value: unknown): value is ModelPresentationAuthority {
  if (typeof value !== "object" || value === null) return false;
  const owner: unknown = Object.getOwnPropertyDescriptor(value, "owner")?.value;
  const generation: unknown = Object.getOwnPropertyDescriptor(value, "generation")?.value;
  return (typeof owner === "object" && owner !== null || typeof owner === "function") && (typeof generation === "object" && generation !== null || typeof generation === "function");
}

/** Read the request's own data fields only; anything else in it is ignored. */
function parse(request: unknown): Parsed | undefined {
  if (typeof request !== "object" || request === null) return undefined;
  const field = (name: string): { ok: boolean; value?: unknown } => {
    const found = Object.getOwnPropertyDescriptor(request, name);
    if (!found) return { ok: true };
    return "value" in found ? { ok: true, value: found.value } : { ok: false };
  };
  const handle = field("handle");
  const mode = field("mode");
  const pointer = field("pointer");
  const cursor = field("cursor");
  if (!handle.ok || !mode.ok || !pointer.ok || !cursor.ok || typeof handle.value !== "string") return undefined;
  if (mode.value !== undefined && !MODES.has(mode.value)) return undefined;
  if (pointer.value !== undefined && typeof pointer.value !== "string" || cursor.value !== undefined && typeof cursor.value !== "string") return undefined;
  return { handle: handle.value, mode: mode.value as ModelPresentationMode | undefined, pointer: pointer.value as string | undefined, cursor: cursor.value as string | undefined };
}

function refused(reason: ModelPresentationRefusal): ModelPresentationRefused {
  const text = modelPresentationEnvelope.refused(reason);
  const encodedBytes = modelPresentationBudget.utf8(text);
  return { status: "refused", reason, text, encodedBytes, asStringBytes: modelPresentationBudget.utf8(JSON.stringify(text)), estimatedTokens: modelPresentationBudget.tokens(encodedBytes), estimate: ESTIMATE };
}

function miss(reason: "unknown" | "restarted" | "foreign_owner" | "stale_generation", fallback: "unknown_handle" | "unknown_cursor"): ModelPresentationRefused {
  return refused(reason === "unknown" ? fallback : reason);
}

/** A broken presenter invariant: raised to the host, never turned into a refusal. */
class PresenterDefect extends Error {}

/** Only the walker's own refusals and the cancel sentinel are interpreted; a trap's message is never read or echoed. */
function failure(error: unknown): ModelPresentationRefused {
  if (error === MODEL_PRESENTATION_CANCELLED) return refused("cancelled");
  if (error instanceof Error && error.message === "records.mutable_json") return refused("subject_mutable");
  if (error instanceof PresenterDefect) throw error;
  return refused("subject_unreadable");
}

function subjectRoot(subject: unknown): HandleRecord {
  if (typeof subject !== "object" || subject === null) throw new Error("model_presentation.invalid_subject");
  const kind: unknown = Object.getOwnPropertyDescriptor(subject, "kind")?.value;
  if (kind === "records") {
    const records: unknown = Object.getOwnPropertyDescriptor(subject, "records")?.value;
    if (!Array.isArray(records) || !Object.isFrozen(records)) throw new Error("model_presentation.invalid_subject");
    return { kind, root: records };
  }
  const described = Object.getOwnPropertyDescriptor(subject, "value");
  if (kind !== "value" || !described || !("value" in described)) throw new Error("model_presentation.invalid_subject");
  return { kind, root: described.value };
}

/**
 * The neutral presenter of complete processed JSON. It keeps the host's
 * reference, shows token-bounded views of it, and continues by opaque cursor
 * until every byte has been shown; it never computes, captures, stores or
 * publishes anything, and its allowance never reaches those paths.
 */
export function createModelJsonPresenter(): ModelJsonPresenter {
  const handles = createModelPresentationLedger<HandleRecord>("h");
  const cursors = createModelPresentationLedger<CursorRecord>("c");
  const sizes = createModelPresentationSizes();
  const placeholder = "c".repeat(cursors.idLength);

  return {
    retain(authority, subject: ModelPresentationSubject) {
      if (!authorityOk(authority)) throw new Error("model_presentation.invalid_authority");
      return { handle: handles.issue(authority, subjectRoot(subject)) };
    },

    async present(authority, request: ModelPresentationRequest, budget, signal): Promise<ModelPresentationResult> {
      if (!authorityOk(authority)) return refused("request_invalid");
      const parsed = parse(request);
      if (!parsed) return refused("request_invalid");
      const allowance: unknown = typeof budget === "object" && budget !== null ? Object.getOwnPropertyDescriptor(budget, "allowanceTokens")?.value : undefined;
      const budgetBytes = modelPresentationBudget.bytes(allowance);
      if (budgetBytes === undefined) return refused("allowance_invalid");
      const allowanceTokens = allowance as number;
      if (signal?.aborted) return refused("cancelled");
      const held = handles.resolve(authority, parsed.handle);
      if (!held.ok) return miss(held.reason, "unknown_handle");
      let continued: CursorRecord | undefined;
      if (parsed.cursor !== undefined) {
        const found = cursors.resolve(authority, parsed.cursor);
        if (!found.ok) return miss(found.reason, "unknown_cursor");
        continued = found.record;
        if (continued.handle !== parsed.handle || parsed.mode !== undefined && parsed.mode !== continued.mode || parsed.pointer !== undefined && parsed.pointer !== continued.pointer) return refused("cursor_mismatch");
      }
      const mode = continued?.mode ?? parsed.mode ?? "structure";
      const pointer = continued?.pointer ?? parsed.pointer ?? "";
      const tick = createModelPresentationPace(signal);
      try {
        const resolved = resolveModelPresentationPointer(held.record.root, pointer);
        if (!resolved.ok) return refused(resolved.reason);
        const node = continued?.node ?? await sizes.node(resolved.value, tick);
        if (mode === "records" && node.type !== "array") return refused("mode_not_applicable");
        const total = mode === "json" ? node.canonicalBytes : node.count ?? 0;
        const startIndex = continued?.startIndex ?? 0;
        const view: ModelPresentationHead = { handle: parsed.handle, kind: held.record.kind, mode, pointer, node };
        const unit = mode === "json" ? "bytes" : mode === "records" ? "records" : "children";
        // The envelope at its widest for an allowance: every number at its largest, a cursor in place of null.
        const widest = (tokens: number) => modelPresentationBudget.utf8(modelPresentationEnvelope.shown(view, { unit, startIndex, endIndexExclusive: total, total }, false, placeholder, tokens, tokens, modelPresentationEnvelope.empty(mode)));
        const fixed = widest(allowanceTokens);
        const page = await PAGES[mode]({ value: resolved.value, position: continued?.position, room: budgetBytes - fixed, startIndex, total, tick, sizes });
        if (page.kind === "overflow") {
          // The smallest allowance that shows one unit, counting the wider numbers that allowance itself writes.
          let minimumTokens = modelPresentationBudget.tokens(fixed + page.minimumBytes);
          for (let wider = modelPresentationBudget.tokens(widest(minimumTokens) + page.minimumBytes); wider > minimumTokens; wider = modelPresentationBudget.tokens(widest(minimumTokens) + page.minimumBytes)) minimumTokens = wider;
          const settled = modelPresentationEnvelope.settle((tokens) => modelPresentationEnvelope.overflow(view, tokens, allowanceTokens, minimumTokens));
          return { status: "overflow", text: settled.text, encodedBytes: settled.bytes, asStringBytes: modelPresentationBudget.utf8(JSON.stringify(settled.text)), estimatedTokens: modelPresentationBudget.tokens(settled.bytes), estimate: ESTIMATE, allowanceTokens, kind: view.kind, mode, pointer, node, minimumEstimatedTokens: minimumTokens, complete: false, next: null };
        }
        if (!page.complete && page.payload === modelPresentationEnvelope.empty(mode)) throw new PresenterDefect("model_presentation.no_progress");
        const next = page.next ? cursors.issue(authority, { handle: parsed.handle, mode, pointer, node, startIndex: page.coverage.endIndexExclusive, position: page.next }) : null;
        const settled = modelPresentationEnvelope.settle((tokens) => modelPresentationEnvelope.shown(view, page.coverage, page.complete, next, tokens, allowanceTokens, page.payload));
        if (settled.bytes > budgetBytes) throw new PresenterDefect("model_presentation.budget_breach");
        return { status: "shown", text: settled.text, encodedBytes: settled.bytes, asStringBytes: modelPresentationBudget.utf8(JSON.stringify(settled.text)), estimatedTokens: modelPresentationBudget.tokens(settled.bytes), estimate: ESTIMATE, allowanceTokens, kind: view.kind, mode, pointer, node, coverage: page.coverage, complete: page.complete, next };
      } catch (error) {
        return failure(error);
      }
    },

    release(owner) {
      handles.release(owner);
      cursors.release(owner);
    }
  };
}
