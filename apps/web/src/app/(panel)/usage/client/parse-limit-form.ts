import type { LimitFormValues, SpendingLimitChange } from "./types";

/** The change the form asks for, or the sentence that says what to fix. */
export function parseLimitForm(values: LimitFormValues, existingLimitId: string | null): { ok: true; change: SpendingLimitChange } | { ok: false; error: string } {
  const monthlyLimitUsd = Number(values.amount);
  if (values.amount.trim() === "" || !Number.isFinite(monthlyLimitUsd) || monthlyLimitUsd <= 0) return { ok: false, error: "Enter a monthly limit above 0." };
  if (existingLimitId !== null) return { ok: true, change: { kind: "change", limitId: existingLimitId, monthlyLimitUsd } };
  const keyId = values.keyId.trim();
  const scopeId = values.scopeId.trim();
  if (keyId === "") return { ok: false, error: "Enter the model key this limit applies to." };
  if (scopeId === "") return { ok: false, error: values.scopeKind === "team" ? "Enter the team this limit applies to." : "Enter the person this limit applies to." };
  return { ok: true, change: { kind: "create", keyId, scope: values.scopeKind === "team" ? { kind: "team", teamId: scopeId } : { kind: "person", userId: scopeId }, monthlyLimitUsd } };
}
