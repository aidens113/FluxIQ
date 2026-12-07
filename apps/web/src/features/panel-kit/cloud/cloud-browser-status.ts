import type { StatusTone } from "../status/status-tone";

/** A cloud browser's state as a person sees it. */
export type CloudBrowserStatus = "starting" | "ready" | "running" | "needs-you" | "stopped" | "problem";

/** The one wording and tone of each cloud browser state, on every page and in the extension. */
export const CLOUD_BROWSER_STATUS_WORDS: Readonly<Record<CloudBrowserStatus, { label: string; tone: StatusTone }>> = Object.freeze({
  starting: { label: "Starting", tone: "active" },
  ready: { label: "Ready", tone: "ok" },
  running: { label: "Running a Flow", tone: "active" },
  "needs-you": { label: "Needs you", tone: "waiting" },
  stopped: { label: "Stopped", tone: "neutral" },
  problem: { label: "Problem", tone: "danger" }
});
