// How a build that creates or improves a Flow is authored. There is one way:
//
// - `answer-first` (the product default since 2026-11-27, t1093; the only mode
//   since t1114): a single live exploration that must reach the person's
//   result, with no trial, reset or dry run inside it. It writes the draft as
//   it goes and ends with the result judged, or with its budget gone
//   (`framework/automation-service/service/answer-first/`).
//
// The retired `FLUXIQ_AUTHORING_MODE` start check now lives in
// `platform/server-settings/refuse-authoring-mode.ts`, not here.

/** Every mode, in the spelling the runtime uses. */
export const AUTOMATION_STUDIO_AUTHORING_MODES = Object.freeze(["answer-first"] as const);

export type AutomationStudioAuthoringMode = (typeof AUTOMATION_STUDIO_AUTHORING_MODES)[number];

/** The one authoring mode. */
export const AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT: AutomationStudioAuthoringMode = "answer-first";

/** Whether `value` is one of the modes, exactly as spelled. */
export function isAutomationStudioAuthoringMode(value: unknown): value is AutomationStudioAuthoringMode {
  return typeof value === "string" && (AUTOMATION_STUDIO_AUTHORING_MODES as readonly string[]).includes(value);
}

/** The authoring mode this Core runs in: always `answer-first`. */
export function resolveAutomationStudioAuthoringMode(): AutomationStudioAuthoringMode {
  return AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT;
}
