import type { DataExpression, DataStep } from "@fluxiq/contracts/fluxnode";

/** Executable data operations with no external read, write, callback or Flow call. */
export type PureDataStep =
  | Exclude<DataStep, { kind: "map" | "sink" | "transform" | "join" }>
  | (Extract<DataStep, { kind: "transform" }> & { expression: DataExpression; callback?: never; batchSize?: never })
  | (Extract<DataStep, { kind: "join" }> & { with: { step: string } });
