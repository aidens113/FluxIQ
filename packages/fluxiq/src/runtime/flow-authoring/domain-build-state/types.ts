import type { JsonValue } from "../../../core/index.ts";

/**
 * Where a domain's value lives: one Flow, and within it one build or none.
 * `buildId` absent means flow-scoped -- a value that outlives one build into
 * later builds and runs of the same Flow. Present, it is the evidence build
 * scope's `buildId` (`../llm/harness-options/evidence-build-scope.ts`): the
 * build record's id, or the run's for a recovery exploration.
 */
export type AutomationStudioDomainBuildStateScope = {
  readonly projectId: string;
  readonly flowId: string;
  readonly buildId?: string;
};

/** One build of one Flow, as the engine starts and ends it (`./store.ts`). */
export type AutomationStudioDomainBuildStateBuild = {
  readonly projectId: string;
  readonly flowId: string;
  readonly buildId: string;
};

/**
 * The durable values one registered domain keeps per build or per Flow
 * (`./accessor.ts`). Each value is opaque JSON Core never reads or logs, of
 * any size, under any number of keys: a build's values last until the build
 * ends, the Flow's own until the domain drops them. Every read and write is
 * async; it refuses with `AutomationStudioDomainBuildStateRefusal` a name
 * outside its format or a value that is not plain JSON, and fails with the
 * storage's own error when the storage fails.
 */
export type AutomationStudioDomainBuildState = {
  readonly domainId: string;
  /** The value under `key`, or undefined when none was put or it was dropped. A copy: changing it changes nothing stored. */
  get(scope: AutomationStudioDomainBuildStateScope, key: string): Promise<JsonValue | undefined>;
  /** Stores `value` under `key`, replacing any earlier one and touching no other key. */
  put(scope: AutomationStudioDomainBuildStateScope, key: string, value: JsonValue): Promise<void>;
  /** Removes the value under `key`; whether there was one. */
  drop(scope: AutomationStudioDomainBuildStateScope, key: string): Promise<boolean>;
};
