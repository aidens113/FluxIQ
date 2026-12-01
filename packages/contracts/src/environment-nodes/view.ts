import type { EnvironmentNode } from "./node/index.ts";

/** What a client reports of its environment at one moment. `settled` is the client's report, never a wait in Core. */
export type EnvironmentView = { nodes: EnvironmentNode[]; settled: boolean; context?: Record<string, string> };
