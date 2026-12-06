import { automationStudioLlmLoopDigest } from "./meaningful-input.ts";

/**
 * Extracts normalized, handle-stripped non-empty line digests from an environment
 * view string so repeat guards and loop detectors can distinguish genuinely
 * growing viewport slices from stagnant repeats.
 */
export function automationStudioLlmLoopViewLineDigests(view: unknown): readonly string[] | undefined {
  if (typeof view !== "string" || !view.trim()) return undefined;
  const digests: string[] = [];
  for (const raw of view.split(/\r?\n/u)) {
    const line = raw.replace(/^\s*\[[^\]]+\]\s*/u, "").replace(/\[n[a-z0-9]{2,}\]/gu, "").trim();
    if (line.length > 0) digests.push(automationStudioLlmLoopDigest(line));
  }
  return digests.length > 0 ? digests : undefined;
}
