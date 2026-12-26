import type { ConceptLexiconEntry, SymbolicObservation, ViewStateDiff } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** Reasoner-safe snapshot of one visible node without `ref` or secret attribute values. */
export type WorkingMemoryNodeSnapshot = {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly childIds: readonly string[];
  readonly attributes: Readonly<Record<string, JsonValue>>;
  readonly actions: readonly string[];
  readonly secretAttributeNames: readonly string[];
};

/** Input passed to an optional deterministic text grounder for each exposed string attribute. */
export type GroundTextInput = {
  readonly nodeId: string;
  readonly attribute: string;
  readonly text: string;
  readonly stepIndex: number;
  readonly observedAtMs: number;
  readonly lexicon?: readonly ConceptLexiconEntry[];
};

/** Optional text grounding callback returning grounded symbolic observations for a string attribute. */
export type GroundTextCallback = (input: GroundTextInput) => readonly SymbolicObservation[];

/** Opaque bounded cross-step cache reusing deterministic text grounding across `ingestEnvironmentView` calls. */
export interface WorkingMemoryGroundingCache {
  /** Clears all cached grounding and full-text analysis entries. */
  clear(): void;
}

/** Inputs required to ingest an EnvironmentView into transient symbolic working memory. */
export type IngestEnvironmentViewInput = {
  readonly environment: Environment;
  readonly view: EnvironmentView;
  readonly previous?: WorkingMemoryState;
  readonly lexicon?: readonly ConceptLexiconEntry[];
  readonly groundText?: GroundTextCallback;
  readonly groundingCache?: WorkingMemoryGroundingCache;
  readonly viewSequence?: number;
  readonly observedAtMs?: number;
  readonly dataReturned?: JsonValue;
};

/** Optional execution metadata attached to a computed ViewStateDiff. */
export type ViewStateDiffMeta = {
  readonly actionId?: string;
  readonly targetNodeId?: string;
  readonly recordedAtMs?: number;
};

/** Transient per-run symbolic state for one ingested EnvironmentView. */
export type WorkingMemoryState = {
  readonly snapshotId: string;
  readonly environmentId: string;
  readonly stepIndex: number;
  readonly observedAtMs: number;
  readonly settled: boolean;
  readonly context: Readonly<Record<string, string>>;
  readonly nodes: ReadonlyMap<string, WorkingMemoryNodeSnapshot>;
  readonly rootNodeIds: readonly string[];
  readonly observations: readonly SymbolicObservation[];
  readonly observationsByPredicate: ReadonlyMap<string, readonly SymbolicObservation[]>;
  readonly observationsByNodeId: ReadonlyMap<string, readonly SymbolicObservation[]>;
  readonly stateSignature: string;
  readonly diffFromPrevious?: ViewStateDiff;
  readonly resolveRef: (nodeId: string) => string | undefined;
};
