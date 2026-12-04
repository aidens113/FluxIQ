import type { EnvironmentReadData } from "../read/index.ts";

/** The longest name Core's reader of left-out rows takes for a condition. */
const LONGEST_NAME = 64;

/** What a read's condition is called where the model reads of it: the shown column it tested, else its place from 1. */
export function environmentConditionName(conditions: NonNullable<EnvironmentReadData["conditions"]>, place: number): string {
  const column = conditions.tested[place]?.column;
  return column !== undefined && column.length <= LONGEST_NAME ? column : `condition ${place + 1}`;
}
