import type { AutomationStudioActionQuestionTarget } from "./target.ts";
import type { AutomationStudioActionQuestionValue } from "./value.ts";

/** The targets and values a declaration gives for its question, read; `undefined` for a list that holds anything else, which no question is made of. */
export const automationStudioActionQuestionRead = Object.freeze({
  targets(given: unknown): AutomationStudioActionQuestionTarget[] | undefined {
    if (given === undefined) return [];
    if (!Array.isArray(given) || !given.every(isTarget)) return undefined;
    return given.map((target): AutomationStudioActionQuestionTarget => ({ role: target.role, kind: target.kind, ...(target.name === undefined ? {} : { name: target.name }), ...(target.within === undefined ? {} : { within: target.within }), ...(target.later === true ? { later: true } : {}) }));
  },
  values(given: unknown): AutomationStudioActionQuestionValue[] | undefined {
    if (given === undefined) return [];
    if (!Array.isArray(given) || !given.every(isValue)) return undefined;
    return given.map((value) => ("value" in value ? { name: value.name, value: value.value } : { name: value.name, left: value.left }));
  }
});

function isTarget(value: unknown): value is AutomationStudioActionQuestionTarget {
  return isRecord(value) && Object.keys(value).every((key) => ["role", "kind", "name", "within", "later"].includes(key))
    && isText(value.role) && isText(value.kind) && (value.name === undefined || isText(value.name)) && (value.within === undefined || isText(value.within))
    && (value.later === undefined || value.later === true);
}

function isValue(value: unknown): value is AutomationStudioActionQuestionValue {
  if (!isRecord(value) || !isText(value.name) || Object.keys(value).length !== 2) return false;
  return typeof value.value === "string" || value.left === "private" || value.left === "later";
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
