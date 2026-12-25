import type {
  ConceptLexiconEntry,
  ExtractionPolicy,
  ExtractionSort,
  GoalConstraint,
  GoalFilterExpr,
  GoalSelection,
  GoalSpec
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { JsonTypeSchema } from "@fluxiq/contracts/fluxnode";
import type {
  CompiledKnowledgeBase,
  KBQueryProvider,
  WorkingSetBudget
} from "../knowledge-base/index.ts";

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

/** Confidence grade assigned by the zero-LLM plain-English goal compiler. */
export type PlainEnglishGoalConfidence = "exact" | "compositional";

/** Structured fail-closed rejection codes for plain-English goal compilation. */
export type PlainEnglishGoalFailureCode =
  | "empty"
  | "ambiguous"
  | "unsupported_intent"
  | "contradictory_constraints"
  | "unsafe_unconfirmed";

/** Input accepted by synchronous `compilePlainEnglishGoal`. */
export type PlainEnglishGoalCompileInput = {
  readonly text: string;
  readonly kb?: CompiledKnowledgeBase;
  readonly lexicon?: readonly ConceptLexiconEntry[];
  readonly inputValues?: Readonly<Record<string, JsonValue>>;
  readonly goalHash?: string;
};

/** Input accepted by provider-backed `compilePlainEnglishGoalAsync`. */
export type PlainEnglishGoalAsyncCompileInput = {
  readonly text: string;
  readonly kbProvider: KBQueryProvider;
  readonly environment?: Environment;
  readonly budget?: WorkingSetBudget;
  readonly inputValues?: Readonly<Record<string, JsonValue>>;
  readonly goalHash?: string;
};

/** Successful compilation outcome carrying a schema-valid `GoalSpec` and deterministic trace. */
export type PlainEnglishGoalSuccess = {
  readonly ok: true;
  readonly goal: GoalSpec;
  readonly confidence: PlainEnglishGoalConfidence;
  readonly trace: readonly string[];
  readonly detectedIntents: readonly string[];
};

/** Fail-closed rejection outcome returned when phrasing is empty, ambiguous, unsafe, contradictory, or unsupported. */
export type PlainEnglishGoalFailure = {
  readonly ok: false;
  readonly code: PlainEnglishGoalFailureCode;
  readonly reason: string;
  readonly unresolvedPhrases: readonly string[];
};

/** Discriminated result returned by the deterministic plain-English goal compiler. */
export type PlainEnglishGoalCompileResult =
  | PlainEnglishGoalSuccess
  | PlainEnglishGoalFailure;

/** Structured constraint bundle extracted deterministically from instruction clauses. */
export type ParsedGoalConstraints = {
  readonly constraints: readonly GoalConstraint[];
  readonly filterExpr?: GoalFilterExpr;
  readonly extractionPolicy?: ExtractionPolicy;
  readonly sortSpec?: ExtractionSort;
  readonly batchLimit?: number;
  readonly rowLimit?: number;
  readonly dedupeBy?: "all" | readonly string[];
  readonly preserveOrder?: boolean;
  readonly optionalFields?: readonly string[];
  readonly sourceHint?: string;
  readonly siteHint?: string;
  readonly select?: GoalSelection;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  readonly explicitFields?: readonly string[];
  readonly forbiddenActions: readonly string[];
  readonly itemPhrase?: string;
  readonly descriptorTokens: readonly string[];
  readonly placeholders: readonly string[];
  readonly hasFilterClause: boolean;
  readonly hasSortClause: boolean;
  readonly hasCheckClause: boolean;
  readonly consumedSpans: readonly string[];
  readonly consumedRanges: readonly (readonly [number, number])[];
  readonly contradictions: readonly string[];
  readonly trace: readonly string[];
};
