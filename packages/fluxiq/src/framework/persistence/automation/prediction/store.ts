import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { JsonObject } from "../../../../core/index.ts";
import {
  DEFAULT_PREDICTION_POLICY,
  computeTransitionKey,
  hasSecretTemplateParam,
  type PredictionLookupQuery,
  type PredictionLookupResult,
  type PredictionTransitionEntry,
  type PredictionWriteRequest
} from "../../../../runtime/next-action-prediction/index.ts";
import {
  programJsonDocumentTransaction,
  type ProgramJsonLockedDocument
} from "../../program-state/document-transaction/index.ts";
import {
  ProgramJsonStore,
  ProgramStateReadError,
  safeSegment
} from "../../program-state/storage.ts";
import {
  PREDICTION_STORE_FOLDER,
  PREDICTION_STORE_SCHEMA_VERSION,
  type NextActionPredictionStore,
  type NextActionPredictionStoreOptions,
  type PredictionStoreDocument
} from "./contracts.ts";

function scopeKey(projectId: string, taskId: string): string {
  return JSON.stringify([projectId, taskId]);
}

function emptyDocument(projectId: string, taskId: string): PredictionStoreDocument {
  return {
    kind: "next_action_predictions",
    schemaVersion: PREDICTION_STORE_SCHEMA_VERSION,
    projectId,
    taskId,
    entries: {}
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReadableEntry(value: unknown): value is PredictionTransitionEntry {
  if (!isPlainRecord(value)) return false;
  if (typeof value.key !== "string" || typeof value.stateSignature !== "string" || typeof value.intentKey !== "string") {
    return false;
  }
  if (value.matchTier !== "settled" && value.matchTier !== "coarse") return false;
  if (typeof value.predictedActionKey !== "string" || !isPlainRecord(value.predictedAction)) return false;
  if (typeof value.predictedAction.toolId !== "string" || !isPlainRecord(value.predictedAction.params)) return false;
  if (!isPlainRecord(value.preconditions) || !Array.isArray(value.preconditions.requiredNodes)) return false;
  if (!isPlainRecord(value.stats)) return false;
  if (typeof value.stats.ewmaConfidence !== "number" || typeof value.stats.lastUpdatedAtMs !== "number") return false;
  if (!Array.isArray(value.alternatives) || !Array.isArray(value.recentEdits)) return false;
  return typeof value.version === "number";
}

function readDocument(value: JsonObject, projectId: string, taskId: string): PredictionStoreDocument | undefined {
  if (
    value.kind !== "next_action_predictions" ||
    value.schemaVersion !== PREDICTION_STORE_SCHEMA_VERSION ||
    value.projectId !== projectId ||
    value.taskId !== taskId ||
    !isPlainRecord(value.entries)
  ) {
    return undefined;
  }
  const cleanEntries: Record<string, PredictionTransitionEntry> = {};
  for (const [key, entry] of Object.entries(value.entries)) {
    if (isReadableEntry(entry) && !hasSecretTemplateParam(entry.predictedAction)) {
      cleanEntries[key] = entry;
    }
  }
  return {
    kind: "next_action_predictions",
    schemaVersion: PREDICTION_STORE_SCHEMA_VERSION,
    projectId,
    taskId,
    entries: cleanEntries
  };
}

function isExpired(entry: PredictionTransitionEntry, ttlMs: number, nowMs: number): boolean {
  if (!Number.isFinite(ttlMs) || ttlMs < 0) return false;
  return nowMs - entry.stats.lastUpdatedAtMs > ttlMs;
}

function pruneExpired(
  entries: Readonly<Record<string, PredictionTransitionEntry>>,
  ttlMs: number,
  nowMs: number
): Record<string, PredictionTransitionEntry> {
  const next: Record<string, PredictionTransitionEntry> = {};
  for (const [key, entry] of Object.entries(entries)) {
    if (!isExpired(entry, ttlMs, nowMs)) next[key] = entry;
  }
  return next;
}

function evictOverflow(
  entries: Readonly<Record<string, PredictionTransitionEntry>>,
  maxEntries: number,
  protectedKey: string
): Record<string, PredictionTransitionEntry> {
  const limit = Math.max(1, Math.floor(maxEntries));
  const pairs = Object.entries(entries);
  if (pairs.length <= limit) return { ...entries };
  const hasProtected = Object.hasOwn(entries, protectedKey);
  const candidates = pairs
    .filter(([key]) => key !== protectedKey)
    .sort(([, left], [, right]) => {
      if (left.stats.ewmaConfidence !== right.stats.ewmaConfidence) {
        return left.stats.ewmaConfidence - right.stats.ewmaConfidence;
      }
      return left.stats.lastUpdatedAtMs - right.stats.lastUpdatedAtMs;
    });
  const allowedOthers = hasProtected ? Math.max(0, limit - 1) : limit;
  const kept = candidates.slice(candidates.length - allowedOthers);
  const next: Record<string, PredictionTransitionEntry> = {};
  for (const [key, entry] of kept) next[key] = entry;
  if (hasProtected) next[protectedKey] = entries[protectedKey]!;
  return next;
}

async function setAside(file: string): Promise<void> {
  try {
    await rename(file, `${file}.unreadable`);
  } catch {
    /* best-effort: nothing to move, or it cannot be moved, and the write that follows replaces it */
  }
}

/**
 * Creates a persistent next-action prediction store backed by `ProgramJsonStore` and
 * `programJsonDocumentTransaction` (`<projectDir>/next-action-predictions/<safeSegment(taskId)>.json`).
 * Falls back to in-memory storage when `paths.root` is absent.
 */
export function createNextActionPredictionStore(
  options: NextActionPredictionStoreOptions = {}
): NextActionPredictionStore {
  const paths = options.paths;
  const now = options.now ?? (() => Date.now());
  const memory = new Map<string, PredictionStoreDocument>();
  const queues = new Map<string, Promise<unknown>>();
  const writing = new Set<Promise<unknown>>();

  function hasDiskRoot(): boolean {
    return Boolean(paths?.root);
  }

  function taskFile(projectId: string, taskId: string): string {
    if (!paths?.root) {
      throw new Error("Next-action prediction store has no storage root configured.");
    }
    return paths.projectFile(projectId, PREDICTION_STORE_FOLDER, `${safeSegment(taskId)}.json`);
  }

  function tracked<T>(work: Promise<T>): Promise<T> {
    writing.add(work);
    const settled = () => {
      writing.delete(work);
    };
    work.then(settled, settled);
    return work;
  }

  async function queued<T>(key: string, work: () => Promise<T>): Promise<T> {
    const running = (queues.get(key) ?? Promise.resolve()).then(work, work);
    queues.set(
      key,
      running.then(
        () => undefined,
        () => undefined
      )
    );
    return await running;
  }

  async function readRawFile(file: string): Promise<JsonObject | undefined> {
    try {
      const value = await new ProgramJsonStore<JsonObject>(file, () => ({})).read();
      return Object.keys(value).length > 0 ? value : undefined;
    } catch (error) {
      if (!(error instanceof ProgramStateReadError)) throw error;
      return undefined;
    }
  }

  async function orSetAside(
    file: string,
    projectId: string,
    taskId: string,
    read?: () => Promise<JsonObject | undefined>
  ): Promise<PredictionStoreDocument | undefined> {
    let value: JsonObject | undefined;
    try {
      value = read ? await read() : await new ProgramJsonStore<JsonObject>(file, () => ({})).read();
    } catch (error) {
      if (!(error instanceof ProgramStateReadError)) throw error;
      await setAside(file);
      return undefined;
    }
    if (!value || Object.keys(value).length === 0) return undefined;
    const parsed = readDocument(value, projectId, taskId);
    if (!parsed) await setAside(file);
    return parsed;
  }

  async function readTaskDocument(projectId: string, taskId: string): Promise<PredictionStoreDocument | undefined> {
    if (!hasDiskRoot()) return memory.get(scopeKey(projectId, taskId));
    const value = await readRawFile(taskFile(projectId, taskId));
    return value ? readDocument(value, projectId, taskId) : undefined;
  }

  async function mutateDocument<TResult>(
    projectId: string,
    taskId: string,
    mutator: (current: PredictionStoreDocument | undefined) => {
      readonly next?: PredictionStoreDocument;
      readonly result: TResult;
    }
  ): Promise<TResult> {
    const key = scopeKey(projectId, taskId);
    return await tracked(
      queued(key, async () => {
        const apply = async (document?: ProgramJsonLockedDocument): Promise<TResult> => {
          const current = document
            ? await orSetAside(taskFile(projectId, taskId), projectId, taskId, document.read)
            : memory.get(key);
          const outcome = mutator(current ? structuredClone(current) : undefined);
          if (outcome.next) {
            if (document) await document.write(outcome.next as unknown as JsonObject);
            else memory.set(key, structuredClone(outcome.next));
          }
          return outcome.result;
        };
        if (!hasDiskRoot()) return await apply();
        const file = taskFile(projectId, taskId);
        if (options.ensureProjectStructure) {
          await options.ensureProjectStructure(projectId);
        }
        if (!(await ProgramJsonStore.existingOwningLayout(file))) {
          await mkdir(path.dirname(file), { recursive: true });
        }
        return await programJsonDocumentTransaction(file, apply);
      })
    );
  }

  async function writeEntry(input: PredictionWriteRequest): Promise<PredictionTransitionEntry> {
    if (hasSecretTemplateParam(input.entry.predictedAction)) {
      throw new Error("Refusing to persist a next-action prediction entry with secret-bound parameters.");
    }
    const nowMs = input.nowMs ?? now();
    const clonedEntry = structuredClone(input.entry);
    return await mutateDocument(input.projectId, input.taskId, (current) => {
      const base = current ?? emptyDocument(input.projectId, input.taskId);
      const live = pruneExpired(base.entries, input.ttlMs, nowMs);
      live[clonedEntry.key] = clonedEntry;
      const retained = evictOverflow(live, input.maxEntries, clonedEntry.key);
      return {
        next: {
          kind: "next_action_predictions",
          schemaVersion: PREDICTION_STORE_SCHEMA_VERSION,
          projectId: input.projectId,
          taskId: input.taskId,
          entries: retained
        },
        result: structuredClone(clonedEntry)
      };
    });
  }

  async function lookup(query: PredictionLookupQuery): Promise<PredictionLookupResult | undefined> {
    const doc = await readTaskDocument(query.projectId, query.taskId);
    if (!doc) return undefined;
    const nowMs = query.nowMs ?? now();
    const ttlMs = query.ttlMs ?? DEFAULT_PREDICTION_POLICY.ttlMs;
    if (query.settledStateSignature !== undefined) {
      const settledKey = computeTransitionKey(
        query.environmentId,
        "settled",
        query.settledStateSignature,
        query.intentKey
      );
      const settled = doc.entries[settledKey];
      if (settled && !isExpired(settled, ttlMs, nowMs)) {
        return { entry: structuredClone(settled), matchTier: "settled" };
      }
    }
    if (query.coarseStateSignature !== undefined) {
      const coarseKey = computeTransitionKey(
        query.environmentId,
        "coarse",
        query.coarseStateSignature,
        query.intentKey
      );
      const coarse = doc.entries[coarseKey];
      if (coarse && !isExpired(coarse, ttlMs, nowMs)) {
        return { entry: structuredClone(coarse), matchTier: "coarse" };
      }
    }
    return undefined;
  }

  async function get(
    projectId: string,
    taskId: string,
    key: string
  ): Promise<PredictionTransitionEntry | undefined> {
    const doc = await readTaskDocument(projectId, taskId);
    const entry = doc?.entries[key];
    return entry ? structuredClone(entry) : undefined;
  }

  async function removeEntry(projectId: string, taskId: string, key: string): Promise<boolean> {
    return await mutateDocument(projectId, taskId, (current) => {
      if (!current || !Object.hasOwn(current.entries, key)) {
        return { result: false };
      }
      const nextEntries: Record<string, PredictionTransitionEntry> = {};
      for (const [entryKey, entry] of Object.entries(current.entries)) {
        if (entryKey !== key) nextEntries[entryKey] = entry;
      }
      return {
        next: {
          kind: "next_action_predictions",
          schemaVersion: PREDICTION_STORE_SCHEMA_VERSION,
          projectId,
          taskId,
          entries: nextEntries
        },
        result: true
      };
    });
  }

  async function reset(projectId: string, taskId: string): Promise<void> {
    const key = scopeKey(projectId, taskId);
    await tracked(
      queued(key, async () => {
        if (!hasDiskRoot()) {
          memory.delete(key);
          return;
        }
        await rm(taskFile(projectId, taskId), { force: true });
      })
    );
  }

  async function list(
    projectId: string,
    taskId: string,
    listOptions?: { readonly ttlMs?: number; readonly nowMs?: number }
  ): Promise<PredictionTransitionEntry[]> {
    const doc = await readTaskDocument(projectId, taskId);
    if (!doc) return [];
    const nowMs = listOptions?.nowMs ?? now();
    const ttlMs = listOptions?.ttlMs ?? DEFAULT_PREDICTION_POLICY.ttlMs;
    return Object.values(doc.entries)
      .filter((entry) => !isExpired(entry, ttlMs, nowMs))
      .map((entry) => structuredClone(entry));
  }

  async function drained(): Promise<void> {
    while (writing.size > 0) await Promise.allSettled([...writing]);
  }

  return {
    lookup,
    upsert: writeEntry,
    get,
    put: writeEntry,
    delete: removeEntry,
    reset,
    list,
    drained
  };
}
