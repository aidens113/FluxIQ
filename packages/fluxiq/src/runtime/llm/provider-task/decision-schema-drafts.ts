import type { JsonObject } from "../../../core/index.ts";

/**
 * Whether a decision schema was built for a loop that drafts the Flow (`authoring`): some tool call in it carries the draft's own
 * properties. The request reads it so the draft's guidance is in the head from the first decision, before there is a step to show.
 */
export function automationStudioLlmDecisionSchemaDrafts(schema: JsonObject): boolean {
  const options = Array.isArray(schema.oneOf) ? schema.oneOf : [];
  return options.some((option) => {
    const properties = typeof option === "object" && option !== null && !Array.isArray(option) ? option.properties : undefined;
    return typeof properties === "object" && properties !== null && !Array.isArray(properties) && Object.hasOwn(properties, "act");
  });
}
