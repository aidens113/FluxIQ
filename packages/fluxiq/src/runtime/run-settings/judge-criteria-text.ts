import { automationStudioSetting } from "./read-only/index.ts";

/**
 * The extra criteria the current run's settings (or server layer outside a run) ask the judge to
 * apply, as a short list to put after the judge's question, or nothing when none are set (so the
 * question is sent as it always was). Appended only: a criterion adds to what a yes must meet and
 * never replaces the question.
 */
export function automationStudioJudgeCriteriaText(): string | undefined {
  const criteria = (automationStudioSetting<readonly string[]>("judgeCriteria") ?? []).filter((each) => typeof each === "string" && each.trim() !== "");
  if (criteria.length === 0) return undefined;
  return ["The person who set this up also asks that a yes meet each of these criteria:", ...criteria.map((each) => `- ${each}`)].join("\n");
}
