import { booleanValue } from "../shared/index.ts";
import type { AutomationNodeExecutionContext } from "../contracts.ts";

export function routeFromCondition(context: AutomationNodeExecutionContext, trueRoute = "true", falseRoute = "false"): string {
  return booleanValue(context.inputs.condition ?? context.parameters.condition) ? trueRoute : falseRoute;
}
