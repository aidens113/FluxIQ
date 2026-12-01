// The steps an exported Flow's next run replays (t1114 B13): the export's `flow.saved`, the learned Flow as the task
// kept it (`../flow-export.ts`), read back into the shape the task memory keeps, and the data declaration they were
// written for (`flow.processing`). Their digest is taken here as Core takes it when it saves a Flow
// (`../../answer-first/attempt/remember.ts`): over the steps the Flow proposes, never the opening looks kept beside
// them. It must be the digest the export names, so the import, the version a pin compares and the replay all name one
// Flow; steps that hash to another are refused. Whether the steps still fit together is the attempt's own check, made when the next run routes
// (`../../answer-first/route/`): a Flow that no longer assembles is repaired from them, never run blind.
//
// The task memory's parts are reached by a dynamic import, as the pins reach them (`../pin/`): a static one would
// close a module cycle through the result checks, which the service's barrel already reaches.

import type { FluxNodeFlowExport } from "@fluxiq/contracts/fluxnode";
import { automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioAnswerFirstSavedFlow, AutomationStudioAnswerFirstTaskMemory } from "../../answer-first/task-memory/index.ts";
import type { FluxNodeServiceRefusal } from "../fluxnode-service.ts";

const ID = /^[A-Za-z0-9._:-]{1,128}$/u;
const LABELS = new Set(["confirmed", "refuted", "unverified"]);

export type FluxNodeImportedSteps = { saved: Omit<AutomationStudioAnswerFirstSavedFlow, "flowId">; processing?: AutomationStudioAnswerFirstTaskMemory["processing"] };

export async function fluxNodeImportedSteps(exported: FluxNodeFlowExport, now: number): Promise<FluxNodeImportedSteps | { refusal: FluxNodeServiceRefusal }> {
  const saved = exported.flow.saved;
  if (!isRecord(saved) || !Array.isArray(saved.steps) || saved.steps.length === 0 || !saved.steps.every(isRecord)) {
    return refused("This export holds no learned steps, so a run would have nothing to replay. Export the FluxNode again once a run has saved its Flow.", "import_flow.no_steps", "/flow/flow/saved");
  }
  const steps = structuredClone(saved.steps) as unknown as AutomationStudioFlowDraftStep[];
  // A saved Flow is the steps it proposes: its kept steps also hold what was only looked at, which no digest counts.
  const proposed = steps.filter(automationStudioFlowDraftStepIsProposed);
  if (!proposed.length) return refused("This export holds no learned steps, so a run would have nothing to replay. Export the FluxNode again once a run has saved its Flow.", "import_flow.no_steps", "/flow/flow/saved");
  const stepsDigest = (await import("../../answer-first/task-memory/index.ts")).automationStudioAnswerFirstStepsDigest(proposed);
  const named = [exported.stepsDigest, typeof saved.stepsDigest === "string" ? saved.stepsDigest : undefined].filter((digest): digest is string => digest !== undefined);
  if (named.some((digest) => digest !== stepsDigest)) {
    return refused("The learned steps this export holds are not the version it names, so it cannot be trusted as one Flow.", "import_flow.steps_mismatch", "/flow/stepsDigest");
  }
  let processing: AutomationStudioAnswerFirstTaskMemory["processing"];
  if (exported.flow.processing !== undefined) {
    const { readAutomationStudioAnswerFirstProcessingDeclaration } = await import("../../answer-first/result-processing/index.ts");
    processing = readAutomationStudioAnswerFirstProcessingDeclaration(exported.flow.processing);
    if (processing === undefined) return refused("The data declaration this export holds is not one Core can read.", "import_flow.processing", "/flow/flow/processing");
  }
  const spend = isRecord(saved.spend) ? saved.spend : {};
  const shape = isRecord(saved.shape) && Array.isArray(saved.shape.columns) && saved.shape.columns.every((column) => typeof column === "string") && typeof saved.shape.empty === "boolean" ? { columns: [...saved.shape.columns as string[]], empty: saved.shape.empty } : undefined;
  const stated = Array.isArray(saved.stated) && saved.stated.every((toggle) => isRecord(toggle) && typeof toggle.step === "string" && isRecord(toggle.ensureState)) ? structuredClone(saved.stated) as unknown as AutomationStudioAnswerFirstSavedFlow["stated"] : undefined;
  return {
    saved: {
      attemptId: typeof saved.attemptId === "string" && ID.test(saved.attemptId) ? saved.attemptId : `import.${stepsDigest.slice(0, 16)}`,
      steps, stepsDigest,
      label: typeof saved.label === "string" && LABELS.has(saved.label) ? saved.label as AutomationStudioAnswerFirstSavedFlow["label"] : "unverified",
      provenWhole: saved.provenWhole === true,
      ...(stated ? { stated } : {}),
      ...(shape ? { shape } : {}),
      savedAtMs: typeof saved.savedAtMs === "number" && Number.isSafeInteger(saved.savedAtMs) && saved.savedAtMs >= 0 ? saved.savedAtMs : now,
      spend: { calls: count(spend.calls), usd: typeof spend.usd === "number" && Number.isFinite(spend.usd) && spend.usd >= 0 ? spend.usd : 0 }
    },
    ...(processing === undefined ? {} : { processing })
  };
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function refused(message: string, code: string, path: string): { refusal: FluxNodeServiceRefusal } {
  return { refusal: { code: "invalid_request", message, issues: [{ path, code, message }] } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
