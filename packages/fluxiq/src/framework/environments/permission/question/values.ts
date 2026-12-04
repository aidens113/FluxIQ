import { environmentNodeParamSites, environmentParamsWith, environmentTextHoldsValue, type Environment, type EnvironmentActionCall, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioActionQuestionValue } from "../../../../runtime/action-permissions/index.ts";
import { screenedEnvironmentViewText } from "../../../../runtime/environment-nodes/index.ts";
import { automationStudioFlowDraftIsBindingForm } from "../../../../runtime/flow-authoring/draft/index.ts";
import { isAutomationNodeParameterStateBinding } from "../../../automation-service/nodes/index.ts";
import { environmentParametersWithoutRecordOutput, environmentUnshownKey } from "../../data/index.ts";

/**
 * Every value a call is made with that is not a target, by its parameter's path,
 * in the order the action declares them. A value is not shown where the call's
 * values are private (`environmentQuestionTargets`), where its parameter is
 * named as an attribute the environment does not show, where it holds a value
 * the view keeps from the model (`held`), or where it is shaped like a
 * credential; what it is called still is. One that exists only when the act is
 * made is said as that.
 */
export function environmentQuestionValues(environment: Environment, call: EnvironmentActionCall, given: { private: boolean; held: EnvironmentHeldValues }): AutomationStudioActionQuestionValue[] {
  const action = environment.actions[call.action];
  if (action === undefined) return [];
  const own = environmentParametersWithoutRecordOutput(action, call.params);
  const values = environmentParamsWith(own, Object.fromEntries(environmentNodeParamSites(action, own).map(({ path }) => [path, undefined])));
  const declared = Object.keys(action.params.shape);
  const names = [...declared.filter((name) => Object.hasOwn(values, name)), ...Object.keys(values).filter((name) => !declared.includes(name)).sort()];
  const said: AutomationStudioActionQuestionValue[] = [];
  // What is left to say, the next one last: a list rather than calls inside calls, so how deep a value nests never matters.
  const left = names.map((name): Left => ({ path: name, value: values[name] as JsonValue | undefined, unshown: environmentUnshownKey(environment, name) })).reverse();
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    const { path, value, unshown } = next;
    if (value === undefined || value === null) continue;
    if (automationStudioFlowDraftIsBindingForm(value) || isAutomationNodeParameterStateBinding(value)) said.push({ name: path, left: "later" });
    else if (typeof value === "object") {
      const inner = Array.isArray(value)
        ? value.map((item, index): Left => ({ path: `${path}.${index + 1}`, value: item, unshown }))
        : Object.keys(value).sort().map((key): Left => ({ path: `${path}.${key}`, value: value[key], unshown: unshown || environmentUnshownKey(environment, key) }));
      for (let at = inner.length - 1; at >= 0; at -= 1) left.push(inner[at]!);
    } else {
      const text = String(value);
      const hidden = typeof value !== "boolean" && (given.private || unshown || environmentTextHoldsValue(text, given.held) || screenedEnvironmentViewText(text) !== text);
      said.push(hidden ? { name: path, left: "private" } : { name: path, value: text });
    }
  }
  return said;
}

/** A value still to say, its path, and whether a key on the way to it names an attribute the environment does not show. */
type Left = { path: string; value: JsonValue | undefined; unshown: boolean };
