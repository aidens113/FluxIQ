import { environmentTextScreen, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import { deepFold } from "@fluxiq/contracts/json";
import type { JsonValue } from "../../../../core/index.ts";
import { ENVIRONMENT_VIEW_WITHHELD_VALUE, screenedEnvironmentViewText } from "../../../../runtime/environment-nodes/index.ts";
import { environmentOtherData } from "../../data/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentModelLens, environmentProjectedValue } from "../model-text/index.ts";

const HELD_WITHHELD = "[withheld]";

/**
 * Screens confirmation `facts` returned on a succeeded client action reply
 * before surfacing them in model-visible evidence: strips node secrets, refs
 * and unshown (`showToModel: false`) node attributes, withholds held secrets
 * (`environmentClientHeldValues`), and replaces credential/card-number shapes
 * (`screenedEnvironmentViewText`). Returns undefined when absent or empty.
 */
export function screenEnvironmentActionFacts(
  context: Pick<EnvironmentCallContext, "environment" | "rules">,
  facts: JsonValue | undefined,
  held: EnvironmentHeldValues
): JsonValue | undefined {
  if (isEmptyFact(facts)) return undefined;
  const cellSafe = environmentOtherData(context.rules, facts);
  const modelSafe = environmentProjectedValue(environmentModelLens(context.environment), cellSafe);
  const screen = environmentTextScreen(held, collectedTexts(modelSafe));
  const screened = deepFold<JsonValue, JsonValue>(modelSafe, (at) => {
    if (typeof at === "string") return { result: screenText(at, screen) };
    if (typeof at === "number") return { result: screenNumber(at, screen) };
    if (at === null || typeof at !== "object") return { result: at };
    if (Array.isArray(at)) return { inner: at, close: (items) => items };
    const kept = Object.entries(at).filter(([key]) => !isDeniedFactKey(key));
    const keys = kept.map(([key]) => screenText(key, screen));
    const inner = kept.map(([, item]) => item);
    return {
      inner,
      close: (items) => Object.fromEntries(keys.map((key, index): [string, JsonValue] => [key, items[index]!]))
    };
  });
  return isEmptyFact(screened) ? undefined : screened;
}

function isEmptyFact(value: JsonValue | undefined): value is undefined {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
}

function isDeniedFactKey(key: string): boolean {
  return key.toLowerCase().replace(/[^a-z0-9]/gu, "") === "ref";
}

function screenText(text: string, screen: ReturnType<typeof environmentTextScreen>): string {
  return screenedEnvironmentViewText(screen.screened(text));
}

function screenNumber(value: number, screen: ReturnType<typeof environmentTextScreen>): JsonValue {
  if (!Number.isFinite(value)) return null;
  const text = String(value);
  if (screen.repeats(text)) return HELD_WITHHELD;
  return screenedEnvironmentViewText(text) === text ? value : ENVIRONMENT_VIEW_WITHHELD_VALUE;
}

function collectedTexts(root: JsonValue): string[] {
  const texts: string[] = [];
  const pending: JsonValue[] = [root];
  while (pending.length > 0) {
    const item = pending.pop();
    if (typeof item === "string") {
      texts.push(item);
      continue;
    }
    if (typeof item === "number") {
      if (Number.isFinite(item)) texts.push(String(item));
      continue;
    }
    if (item === null || typeof item !== "object") continue;
    if (Array.isArray(item)) {
      for (let index = item.length - 1; index >= 0; index -= 1) pending.push(item[index]!);
      continue;
    }
    const entries = Object.entries(item);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const [key, child] = entries[index]!;
      if (!isDeniedFactKey(key)) {
        texts.push(key);
        pending.push(child);
      }
    }
  }
  return texts;
}
