import type { GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { JsonTypeSchema } from "@fluxiq/contracts/fluxnode";

/** Provenance of a compiled GoalSpec returned by `CachedGoalCompiler`. */
export type GoalCompilationSource = "native" | "cache" | "grammar" | "translator";

/** Input schema accepted when computing a goal compilation cache key. */
export type GoalInputSchema = JsonTypeSchema | Readonly<Record<string, unknown>>;

/** Request passed to an injected external goal translator port (never imported inside `runtime/connections/`). */
export type GoalTranslationRequest = {
  readonly goal: string;
  readonly normalizedGoal: string;
  readonly goalHash: string;
  readonly inputSchemaSignature: string;
  readonly inputs?: GoalInputSchema;
};

/** External translator port invoked at most once per unique `(goalText, inputSchemaSignature)` hash. */
export type GoalTranslator = (request: GoalTranslationRequest) => GoalSpec | Promise<GoalSpec>;

/** Options for creating a `CachedGoalCompiler`. */
export type CachedGoalCompilerOptions = {
  readonly translator?: GoalTranslator;
};

/** Input accepted by `CachedGoalCompiler.compile`. */
export type CompileGoalInput = {
  readonly goal: string;
  readonly goalSpec?: GoalSpec;
  readonly inputs?: GoalInputSchema;
  readonly inputValues?: Readonly<Record<string, JsonValue>>;
};

/** Result produced by `CachedGoalCompiler.compile`. */
export type CompiledGoalResult = {
  readonly goalSpec: GoalSpec;
  readonly source: GoalCompilationSource;
  readonly cacheHit: boolean;
  readonly goalHash: string;
};

/** Deterministic cached GoalSpec compiler interface. */
export type CachedGoalCompiler = {
  readonly compile: (input: CompileGoalInput) => Promise<CompiledGoalResult>;
  readonly hasCached: (goalHash: string) => boolean;
  readonly cacheSize: () => number;
  readonly clearCache: () => void;
};
