// How an attempt went at its task, in a run result's terms (`FLUXNODE_RUN_PATH_KINDS`): its result
// (`./result-of.ts`) and its evidence (`./evidence/`) say it the same way.

import type { AutomationStudioTaskAttempt } from "@fluxiq/contracts/automation";
import type { FluxNodeRunPathKind } from "@fluxiq/contracts/fluxnode";

const PATHS: Readonly<Record<AutomationStudioTaskAttempt["path"], FluxNodeRunPathKind>> = Object.freeze({ explore: "explored", run_flow: "replayed", run_flow_then_repair: "repaired", run_flow_then_explore: "explored" });

export function fluxNodePathOfAttempt(path: AutomationStudioTaskAttempt["path"]): FluxNodeRunPathKind {
  return PATHS[path];
}
