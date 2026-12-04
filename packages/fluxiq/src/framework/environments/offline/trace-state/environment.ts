import type { Environment, EnvironmentTrace } from "@fluxiq/contracts/environment-nodes";

/** An environment with what it says of its own recordings, when it says anything. */
export type EnvironmentWithTrace = Environment & { readonly trace?: Readonly<EnvironmentTrace> };
