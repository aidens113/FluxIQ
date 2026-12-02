import type { AutomationStudioConversationOnScreen } from "../../../../runtime/conversations/index.ts";

/** The longest start carried from what is on screen: the longest start a FluxNode spec takes (`FLUXNODE_SPEC_LIMITS.startMaxLength`). */
const START_MAX = 2_048;

/**
 * What the client has open. Anything that is not a non-empty string is left out
 * rather than refused: it is context, and a message is not refused for the
 * context it came with.
 *
 * **Where the person is (`pageUrl`) is the client's own string** (t1114; the user, 2026-11-30: Core
 * automates any environment and knows nothing of the web). Core does not read it as a web address or
 * any other kind: a web page, an app's screen or a device's place are all the same opaque start. It is
 * kept within what a start may be (at most a FluxNode spec's start length, with no space or control
 * character, which in a start that reaches a prompt is a mistake or an attempt to break out of it), and
 * the environment the run is in judges it when the run is admitted (the environment's `scope.start`
 * check, through the FluxNode service's environment scope port, and a web spec's own address check).
 */
export function requestedOnScreen(value: unknown): AutomationStudioConversationOnScreen {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const onScreen: AutomationStudioConversationOnScreen = {};
  for (const key of ["flowId", "subflowId", "runId", "recordingId"] as const) {
    const entry = record[key];
    if (typeof entry === "string" && entry.trim()) onScreen[key] = entry.trim();
  }
  const start = typeof record.pageUrl === "string" ? record.pageUrl.trim() : "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point.
  if (start && start.length <= START_MAX && !/[\s\u0000-\u001f\u007f]/u.test(start)) onScreen.pageUrl = start;
  return onScreen;
}
