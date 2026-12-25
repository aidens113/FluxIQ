import { goalSpecSchema, type GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  computeGoalCacheKey,
  computeInputSchemaSignature,
  normalizeGoalText
} from "./cache-key.ts";
import { compileGoalWithGrammar } from "./grammar.ts";
import type {
  CachedGoalCompiler,
  CachedGoalCompilerOptions,
  CompileGoalInput,
  CompiledGoalResult
} from "./types.ts";

function validateGoalSpec(candidate: unknown, origin: "native" | "grammar" | "translator"): GoalSpec {
  const parsed = goalSpecSchema.safeParse(candidate);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "goalSpec"}: ${issue.message}`)
      .join("; ");
    throw new Error(`goal_compiler.invalid_${origin}_goal_spec:${details}`);
  }
  return structuredClone(parsed.data);
}

function attachRuntimeContext(
  template: GoalSpec,
  goalHash: string,
  inputValues?: Readonly<Record<string, JsonValue>>
): GoalSpec {
  const cloned = structuredClone(template);
  const mergedBindings: Record<string, JsonValue> = {
    ...(cloned.inputBindings ?? {}),
    ...(inputValues ?? {})
  };
  const hasBindings = Object.keys(mergedBindings).length > 0;

  return {
    ...cloned,
    sourceTextHash: cloned.sourceTextHash ?? goalHash,
    ...(hasBindings ? { inputBindings: mergedBindings } : {})
  };
}

/**
 * Creates a deterministic cached GoalSpec compiler with zero LLM dependencies.
 *
 * Resolution priority:
 * 1. Native `goalSpec` (validated via `goalSpecSchema`; never hits cache, grammar, or translator)
 * 2. Cached template by SHA-256 `(normalizedGoal, inputSchemaSignature)`
 * 3. Unified zero-LLM deterministic compiler (`compileGoalWithGrammar` -> `compilePlainEnglishGoal`), cached on success
 * 4. Optional injected `translator` port, invoked at most once per unique `goalHash`,
 *    validated via `goalSpecSchema` before caching (in-flight requests for the same hash are deduplicated).
 */
export function createCachedGoalCompiler(
  options: CachedGoalCompilerOptions = {}
): CachedGoalCompiler {
  const cache = new Map<string, GoalSpec>();
  const inFlight = new Map<string, Promise<GoalSpec>>();

  async function compile(input: CompileGoalInput): Promise<CompiledGoalResult> {
    const normalizedGoal = normalizeGoalText(input.goal);
    const inputSchemaSignature = computeInputSchemaSignature(input.inputs);
    const goalHash = computeGoalCacheKey(normalizedGoal, inputSchemaSignature);

    if (input.goalSpec !== undefined) {
      const validatedNative = validateGoalSpec(input.goalSpec, "native");
      return {
        goalSpec: attachRuntimeContext(validatedNative, goalHash, input.inputValues),
        source: "native",
        cacheHit: false,
        goalHash
      };
    }

    const cached = cache.get(goalHash);
    if (cached !== undefined) {
      return {
        goalSpec: attachRuntimeContext(cached, goalHash, input.inputValues),
        source: "cache",
        cacheHit: true,
        goalHash
      };
    }

    const fromGrammar = compileGoalWithGrammar({
      goal: normalizedGoal,
      goalHash
    });
    if (fromGrammar !== undefined) {
      const validatedGrammar = validateGoalSpec(fromGrammar, "grammar");
      cache.set(goalHash, validatedGrammar);
      return {
        goalSpec: attachRuntimeContext(validatedGrammar, goalHash, input.inputValues),
        source: "grammar",
        cacheHit: false,
        goalHash
      };
    }

    if (options.translator === undefined) {
      throw new Error(`goal_compiler.no_translator_for_unrecognized_goal:${goalHash}`);
    }

    const existingFlight = inFlight.get(goalHash);
    if (existingFlight !== undefined) {
      const resolvedTemplate = await existingFlight;
      return {
        goalSpec: attachRuntimeContext(resolvedTemplate, goalHash, input.inputValues),
        source: "cache",
        cacheHit: true,
        goalHash
      };
    }

    const translationPromise = Promise.resolve(
      options.translator({
        goal: input.goal,
        normalizedGoal,
        goalHash,
        inputSchemaSignature,
        ...(input.inputs !== undefined ? { inputs: input.inputs } : {})
      })
    ).then((rawSpec) => {
      const validated = validateGoalSpec(rawSpec, "translator");
      cache.set(goalHash, validated);
      return validated;
    });

    inFlight.set(goalHash, translationPromise);
    try {
      const template = await translationPromise;
      return {
        goalSpec: attachRuntimeContext(template, goalHash, input.inputValues),
        source: "translator",
        cacheHit: false,
        goalHash
      };
    } finally {
      inFlight.delete(goalHash);
    }
  }

  return {
    compile,
    hasCached: (goalHash: string) => cache.has(goalHash),
    cacheSize: () => cache.size,
    clearCache: () => {
      cache.clear();
      inFlight.clear();
    }
  };
}
