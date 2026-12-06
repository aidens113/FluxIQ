/** How the panel edits one setting key. */
export type SettingControlSpec =
  | { readonly kind: "boolean" }
  | { readonly kind: "choice"; readonly options: readonly string[] }
  | { readonly kind: "number"; readonly step: string }
  | { readonly kind: "text" }
  | { readonly kind: "json" };

const BOOLEANS = new Set(["recordings", "offlineEngine"]);

const CHOICES: Readonly<Record<string, readonly string[]>> = {
  judge: ["auto", "always", "off"],
  mode: ["auto", "explore"],
  "permissions.askAtStart": ["when-asked", "always"]
};

const NUMBERS: Readonly<Record<string, string>> = {
  retries: "1",
  budgetUsd: "0.05",
  budgetCeilingUsd: "0.05",
  timeoutMs: "1000",
  humanness: "1",
  startingHumanness: "1",
  "deadlines.llmCallMs": "1000",
  "deadlines.judgeMs": "1000",
  "deadlines.personWaitMs": "1000",
  "deadlines.modelSilence.baseMs": "500",
  "deadlines.modelSilence.capMs": "1000",
  "retryWaits.perNodeMs": "1000",
  "retryWaits.perRunMs": "1000",
  "pace.minStepGapMs": "100",
  "assistant.allowanceUsd": "0.05"
};

const JSON_KEYS = new Set(["retryWaits.backoffMs", "judgeCriteria", "prompts", "tools"]);

/** Returns the input control spec for a panel-editable setting key. */
export function settingControlSpec(key: string): SettingControlSpec {
  if (BOOLEANS.has(key)) return { kind: "boolean" };
  const options = CHOICES[key];
  if (options !== undefined) return { kind: "choice", options };
  const step = NUMBERS[key];
  if (step !== undefined) return { kind: "number", step };
  if (JSON_KEYS.has(key)) return { kind: "json" };
  return { kind: "text" };
}

/** Formats a setting value for display inside a text, number, or JSON input. */
export function formatControlDraft(spec: SettingControlSpec, value: unknown): string {
  if (value === undefined || value === null) return "";
  if (spec.kind === "json") return JSON.stringify(value);
  return String(value);
}

/** Parses user text for a number, text, or JSON control into a typed value ready for PUT. */
export function parseControlDraft(spec: SettingControlSpec, raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: false, error: "Enter a value, or choose Clear override." };
  if (spec.kind === "number") {
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return { ok: false, error: "Enter a finite number." };
    return { ok: true, value: parsed };
  }
  if (spec.kind === "json") {
    try {
      return { ok: true, value: JSON.parse(trimmed) as unknown };
    } catch {
      return { ok: false, error: "Enter valid JSON." };
    }
  }
  return { ok: true, value: trimmed };
}
