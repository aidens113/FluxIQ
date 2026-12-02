import type { FluxNodeHttpRefusal } from "../http-refusal.ts";

export type FluxNodeSessionOriginInput = {
  method: string;
  /** The request's `Origin` header, or null. */
  origin: string | null;
  /** The request's `Sec-Fetch-Site` header, or null. */
  fetchSite: string | null;
  /** The panel's own origin (`https://panel.example`): the one origin a cookie call may come from. */
  panelOrigin: string;
};

/**
 * The CSRF check for a call made with the panel's session cookie: it must come from the
 * panel's own origin. Not a blanket refusal of `Origin`, which every page's call carries.
 *
 * - A browser's `Origin`, when sent, must equal the panel's origin exactly.
 * - A browser's `Sec-Fetch-Site`, when sent, must be `same-origin` (or `none`, a person
 *   opening the address themselves, which only a read can be).
 * - A write (`POST`) must carry one of those two as positive evidence: a cookie call that
 *   names neither is refused rather than trusted, so a client that strips them cannot
 *   ride the person's session.
 *
 * Null when the call passes.
 */
export function fluxNodeSessionOriginRefusal(input: FluxNodeSessionOriginInput): FluxNodeHttpRefusal | null {
  const write = input.method.toUpperCase() !== "GET" && input.method.toUpperCase() !== "HEAD";
  const site = input.fetchSite?.trim().toLowerCase() ?? null;
  if (input.origin !== null && input.origin.trim() !== originOf(input.panelOrigin)) return crossSite();
  if (site !== null && site !== "same-origin" && !(site === "none" && !write)) return crossSite();
  if (write && input.origin === null && site !== "same-origin") return crossSite();
  return null;
}

function originOf(value: string): string {
  try {
    return new URL(value).origin;
  } catch (error) {
    if (error instanceof TypeError) return "null-panel-origin";
    throw error;
  }
}

function crossSite(): FluxNodeHttpRefusal {
  return { code: "forbidden", message: "A call made with the panel's sign-in must come from the panel itself." };
}
