// Core-owned repeat-guard and loop-detection policy presets and resolver.
//
// Every threshold has a strict default that preserves historical behaviour when unset.
// Explicit numeric overrides take precedence over the mode preset, and `0` disables the
// corresponding non-safety rule. Permission-refusal and budget/purse guards are enforced
// independently and are never weakened by any mode here.

export type AutomationStudioLlmRepeatPolicyMode = "strict" | "relaxed" | "off";

export type AutomationStudioLlmRepeatPolicyInput = {
  mode?: AutomationStudioLlmRepeatPolicyMode | undefined;
  exactRepeatLimit?: number | undefined;
  nearRepeatAt?: number | undefined;
  sameSuccessAt?: number | undefined;
  sameActAt?: number | undefined;
  singleCycleAt?: number | undefined;
  noProgressWindow?: number | undefined;
  refusalsBeforeChange?: number | undefined;
  allowSameViewActionRepeat?: boolean | undefined;
};

export type AutomationStudioLlmResolvedRepeatPolicy = {
  readonly mode: AutomationStudioLlmRepeatPolicyMode;
  readonly exactRepeatLimit: number;
  readonly nearRepeatAt: number;
  readonly sameSuccessAt: number;
  readonly sameActAt: number;
  readonly singleCycleAt: number;
  readonly noProgressWindow: number;
  readonly refusalsBeforeChange: number;
  readonly allowSameViewActionRepeat: boolean;
};

const STRICT_REPEAT_POLICY: AutomationStudioLlmResolvedRepeatPolicy = Object.freeze({
  mode: "strict",
  exactRepeatLimit: 1,
  nearRepeatAt: 2,
  sameSuccessAt: 3,
  sameActAt: 2,
  singleCycleAt: 3,
  noProgressWindow: 12,
  refusalsBeforeChange: 3,
  allowSameViewActionRepeat: false
});

const RELAXED_REPEAT_POLICY: AutomationStudioLlmResolvedRepeatPolicy = Object.freeze({
  mode: "relaxed",
  exactRepeatLimit: 3,
  nearRepeatAt: 6,
  sameSuccessAt: 8,
  sameActAt: 6,
  singleCycleAt: 6,
  noProgressWindow: 24,
  refusalsBeforeChange: 6,
  allowSameViewActionRepeat: true
});

const OFF_REPEAT_POLICY: AutomationStudioLlmResolvedRepeatPolicy = Object.freeze({
  mode: "off",
  exactRepeatLimit: 0,
  nearRepeatAt: 0,
  sameSuccessAt: 0,
  sameActAt: 0,
  singleCycleAt: 0,
  noProgressWindow: 0,
  refusalsBeforeChange: 0,
  allowSameViewActionRepeat: true
});

const PRESETS: Readonly<Record<AutomationStudioLlmRepeatPolicyMode, AutomationStudioLlmResolvedRepeatPolicy>> = {
  strict: STRICT_REPEAT_POLICY,
  relaxed: RELAXED_REPEAT_POLICY,
  off: OFF_REPEAT_POLICY
};

function resolvedMode(mode: unknown): AutomationStudioLlmRepeatPolicyMode {
  return mode === "strict" || mode === "relaxed" || mode === "off" ? mode : "strict";
}

function resolvedCount(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function resolvedFlag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Resolves a repeat-policy input against its mode preset (`"strict"` by default). */
export function resolveAutomationStudioLlmRepeatPolicy(
  input?: AutomationStudioLlmRepeatPolicyInput
): AutomationStudioLlmResolvedRepeatPolicy {
  if (input === undefined) return STRICT_REPEAT_POLICY;
  const mode = resolvedMode(input.mode);
  const preset = PRESETS[mode];
  return {
    mode,
    exactRepeatLimit: resolvedCount(input.exactRepeatLimit, preset.exactRepeatLimit),
    nearRepeatAt: resolvedCount(input.nearRepeatAt, preset.nearRepeatAt),
    sameSuccessAt: resolvedCount(input.sameSuccessAt, preset.sameSuccessAt),
    sameActAt: resolvedCount(input.sameActAt, preset.sameActAt),
    singleCycleAt: resolvedCount(input.singleCycleAt, preset.singleCycleAt),
    noProgressWindow: resolvedCount(input.noProgressWindow, preset.noProgressWindow),
    refusalsBeforeChange: resolvedCount(input.refusalsBeforeChange, preset.refusalsBeforeChange),
    allowSameViewActionRepeat: resolvedFlag(input.allowSameViewActionRepeat, preset.allowSameViewActionRepeat)
  };
}
