import type { EnvironmentNode } from "./node/index.ts";

/**
 * What a client reports of its environment at one moment. `settled` is the
 * client's report, never a wait in Core. `context` holds facts about the whole
 * view rather than one node (a title, where it stands, what is loading); the
 * model reads each entry as a `name: value` line above the nodes, in the
 * entries' order, every one of them shown, so a client puts nothing there the
 * model must not see.
 */
export type EnvironmentView = { nodes: EnvironmentNode[]; settled: boolean; context?: Record<string, string> };
