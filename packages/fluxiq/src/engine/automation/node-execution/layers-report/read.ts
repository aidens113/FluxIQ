// What an attempt takes from one dispatch's report about layers, and what it stores of the payload (t1131 H-4, B-4).
//
// The two parts are read each by itself, against what the attempt may still keep (`./limit.ts`):
//
//   obstruction     first, since it is what the run has to get past. The attempt holds one, the latest that read, so a
//                   new one is measured beside the closed layers alone. Where it fits it is read as it always was.
//   clearedLayers   then, beside what the attempt keeps by now. Where they fit every layer is read.
//
// A part that does not fit is refused whole, never cut: nothing of it is read, and in the payload the attempt goes
// on to store (its outputs, and all that is made of them) the part stands as the code and its size in bytes. So a
// large list of closed layers does not keep the obstruction beside it from being read, and nothing the attempt
// stores of a report is larger than the bound.

import { automationStudioClearedLayersOf } from "../cleared-layers.ts";
import type { AutomationStudioClearedLayer } from "../cleared-layer.ts";
import { automationStudioObstructionOf, type AutomationStudioObstruction } from "../obstruction/index.ts";
import { automationStudioLayersReportBytes } from "./bytes.ts";
import type { AutomationStudioLayersReportKept } from "./kept.ts";
import { AUTOMATION_STUDIO_LAYERS_REPORT } from "./limit.ts";

type Part = "clearedLayers" | "obstruction";

export function automationStudioLayersReportRead(payload: unknown, kept: AutomationStudioLayersReportKept): {
  /** The layers the report says were closed: all of them, or none where the list was refused. */
  cleared: AutomationStudioClearedLayer[];
  /** The layer the report says stood over the page, where one was reported, fits and reads. */
  obstruction?: AutomationStudioObstruction;
  kept: AutomationStudioLayersReportKept;
  /** The parts refused for their size, each with its whole size in bytes. */
  refused: Partial<Record<Part, number>>;
  /** The payload as the attempt stores it: itself where nothing was refused. */
  stored: unknown;
} {
  const size = automationStudioLayersReportBytes(payload);
  const refused: Partial<Record<Part, number>> = {};
  let held = kept;
  let obstruction: AutomationStudioObstruction | undefined;
  if (size.obstruction > AUTOMATION_STUDIO_LAYERS_REPORT.maxBytes - held.clearedLayers) refused.obstruction = size.obstruction;
  else {
    obstruction = automationStudioObstructionOf(payload);
    if (obstruction) held = { ...held, obstruction: size.obstruction };
  }
  let cleared: AutomationStudioClearedLayer[] = [];
  if (size.clearedLayers > AUTOMATION_STUDIO_LAYERS_REPORT.maxBytes - held.clearedLayers - held.obstruction) refused.clearedLayers = size.clearedLayers;
  else {
    cleared = automationStudioClearedLayersOf(payload);
    held = { ...held, clearedLayers: held.clearedLayers + size.clearedLayers };
  }
  const parts = Object.entries(refused);
  if (parts.length === 0) return { cleared, ...(obstruction ? { obstruction } : {}), kept: held, refused, stored: payload };
  const stored = { ...(payload as object), ...Object.fromEntries(parts.map(([part, bytes]) => [part, { refused: AUTOMATION_STUDIO_LAYERS_REPORT.code, bytes }])) };
  return { cleared, ...(obstruction ? { obstruction } : {}), kept: held, refused, stored };
}
