// Barrel for the experimental symbolic connections runtime.
// Strictly isolated from `runtime/llm` and `runtime/models` (enforced by `connections-zero-llm`).

/** Version of the experimental symbolic connections runtime. */
export const CONNECTIONS_RUNTIME_VERSION = "0.1.0-exp" as const;

export * from "./grounding/index.ts";
export * from "./global-model/index.ts";
export * from "./working-memory/index.ts";
export * from "./knowledge-base/index.ts";
export * from "./inference/index.ts";
export * from "./planner/index.ts";
export * from "./planner/lookahead/index.ts";
export * from "./goal-compiler/index.ts";
export * from "./flow-compiler/index.ts";
export * from "./adapter/index.ts";
export * from "./inspector-api/index.ts";
export * from "./knowledge-gap/index.ts";
export * from "./learning/index.ts";
export * from "./chunking/index.ts";
export * from "./training/index.ts";
export * from "./benchmarks/index.ts";
