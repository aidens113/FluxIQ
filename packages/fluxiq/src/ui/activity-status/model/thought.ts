// Model narration can become the spoken message and live detail. It never
// advances an action's clock or determines its outcome. Core's own deciding
// and retry rows use the same wire kind, but remain structured status.

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";

/** The titles of Core's own deciding rows: the decision being made, and one asked for again. */
const CORE_DECIDING_TITLES: ReadonlySet<string> = new Set(["Deciding the next step", "Asking the AI model again"]);

/** True when `event` carries the model's words -- a reason, a refusal, a recovery choice -- and not an action. */
export function isModelThought(event: ClientGatewayActivity): boolean {
  const detail = event.detail;
  if (detail?.kind !== "thought" || CORE_DECIDING_TITLES.has(detail.title.trim())) return false;
  return typeof detail.text === "string" && detail.text.trim() !== "";
}
