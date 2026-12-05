import { environmentNodeSecretNames, isEnvironmentNodeReference, type Environment, type EnvironmentNode, type EnvironmentNodeModelFormat } from "@fluxiq/contracts/environment-nodes";
import { screenedEnvironmentViewText } from "../../../../../runtime/environment-nodes/index.ts";

/** The formats whose text stands on a node's line by itself, the words a person reads first. An attribute written with its name says a state, not a name. */
const NAMING: readonly EnvironmentNodeModelFormat[] = ["quoted", "value"];

/**
 * What a person would call a node: the text of its attributes the model is
 * shown, those written as quoted text if it has any, else those written as bare
 * values. Never an attribute the model is not shown, one secret on the node, or
 * text shaped like a credential. Nothing for a node with no such text.
 */
export function environmentNodeWords(environment: Environment, node: Pick<EnvironmentNode, "attributes" | "secret">): string | undefined {
  const hiddenSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
  for (const format of NAMING) {
    const words = Object.entries(environment.attributes).flatMap(([name, declared]) => {
      if (declared.showToModel === false || isEnvironmentNodeReference(declared) || declared.modelFormat !== format) return [];
      if (!Object.hasOwn(node.attributes, name) || hiddenSecret?.(name)) return [];
      const value = node.attributes[name];
      const text = typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
      return text && screenedEnvironmentViewText(text) === text ? [text] : [];
    });
    if (words.length > 0) return words.join(" ");
  }
  return undefined;
}
