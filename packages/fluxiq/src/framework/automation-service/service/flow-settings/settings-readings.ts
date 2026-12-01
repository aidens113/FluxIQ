import type { AutomationStudioAdaptationPolicy } from "../../../../flows/authoring/model/index.ts";

// Reading one stored Flow setting: the value when it is one the contract
// allows, and the documented default when it is not.

export function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

/** How a Flow's proposed changes are approved: `auto` unless the stored setting says `manual` or `mixed`. */
export function approvalModeValue(value: unknown): "auto" | "manual" | "mixed" {
  return value === "manual" || value === "mixed" ? value : "auto";
}

export function adaptationPolicyPresetValue(value: unknown): AutomationStudioAdaptationPolicy["preset"] {
  return value === "locked" || value === "observe" || value === "repair" || value === "autonomous" ? value : "adaptive";
}
