import type { SpendingLimitChange } from "./types";

const SPENDING_PATH = "/api/platform/v1/commerce/spending";
const FALLBACK = "The limit could not be saved. Try again in a moment.";

async function sentence(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { error?: unknown };
    return typeof body.error === "string" ? body.error : FALLBACK;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return FALLBACK;
  }
}

/** Creates, changes or removes a spending limit; the sentence why not when the server refuses. */
export async function changeSpendingLimit(change: SpendingLimitChange): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const response = change.kind === "remove"
      ? await fetch(`${SPENDING_PATH}?limitId=${encodeURIComponent(change.limitId)}`, { method: "DELETE" })
      : await fetch(SPENDING_PATH, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(change.kind === "create" ? { keyId: change.keyId, scope: change.scope, monthlyLimitUsd: change.monthlyLimitUsd } : { limitId: change.limitId, monthlyLimitUsd: change.monthlyLimitUsd }) });
    return response.ok ? { ok: true } : { ok: false, error: await sentence(response) };
  } catch (error) {
    return { ok: false, error: error instanceof TypeError ? "The server could not be reached. Try again in a moment." : FALLBACK };
  }
}
