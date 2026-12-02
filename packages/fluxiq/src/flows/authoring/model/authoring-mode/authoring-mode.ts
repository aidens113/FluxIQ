// How a build that creates or improves a Flow is authored. There is one way:
//
// - `answer-first` (the product default since 2026-11-27, t1093; the only mode
//   since t1114): a single live exploration that must reach the person's
//   result, with no trial, reset or dry run inside it. It writes the draft as
//   it goes and ends with the result judged, or with its budget gone
//   (`framework/automation-service/service/answer-first/`). It is the user's
//   direction of 2026-11-03 ("one-time exploration ... then simulation").
//
// The `legacy`, `candidate` and `project` modes were removed with every door
// that could select them (t1114, decision D7: "FLUXNODES ARE THE ONLY WAY TO
// USE FLUXIQ CORE"). A build runs only as a FluxNode run, which always asks for
// answer-first.
//
// `FLUXIQ_AUTHORING_MODE` is still read so a process started with an old value
// refuses rather than silently building another way: unset, blank or
// `answer-first` is accepted; anything else throws.

/** The variable the Core process reads. */
export const AUTOMATION_STUDIO_AUTHORING_MODE_ENV = "FLUXIQ_AUTHORING_MODE";

/** Every mode, in the spelling the variable takes. */
export const AUTOMATION_STUDIO_AUTHORING_MODES = Object.freeze(["answer-first"] as const);

export type AutomationStudioAuthoringMode = (typeof AUTOMATION_STUDIO_AUTHORING_MODES)[number];

/** The mode when nothing is set. */
export const AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT: AutomationStudioAuthoringMode = "answer-first";

type Environment = Readonly<Record<string, string | undefined>>;

function processEnvironment(): Environment {
  return (globalThis as { process?: { env?: Environment } }).process?.env ?? {};
}

/** Whether `value` is one of the modes, exactly as spelled. */
export function isAutomationStudioAuthoringMode(value: unknown): value is AutomationStudioAuthoringMode {
  return typeof value === "string" && (AUTOMATION_STUDIO_AUTHORING_MODES as readonly string[]).includes(value);
}

/**
 * The authoring mode this Core runs in. Unset or blank is the default; any
 * other value that is not a mode throws, naming the variable and the modes.
 */
export function resolveAutomationStudioAuthoringMode(env: Environment = processEnvironment()): AutomationStudioAuthoringMode {
  const raw = env[AUTOMATION_STUDIO_AUTHORING_MODE_ENV];
  if (raw === undefined || raw.trim() === "") return AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT;
  const value = raw.trim();
  if (!isAutomationStudioAuthoringMode(value)) {
    throw new Error(`${AUTOMATION_STUDIO_AUTHORING_MODE_ENV} must be one of ${AUTOMATION_STUDIO_AUTHORING_MODES.join(", ")}. Unset it to use ${AUTOMATION_STUDIO_AUTHORING_MODE_DEFAULT}.`);
  }
  return value;
}
