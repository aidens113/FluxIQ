import { isEnvironmentNodeReference, type Environment, type EnvironmentNodeAttributeMap, type EnvironmentNodeModelFormat } from "@fluxiq/contracts/environment-nodes";

/**
 * A node in the words the model is shown of it: its name, its first shown
 * attribute written in quotes (its label), else its first other shown text; and
 * its kind, its first shown attribute written as a bare value (a role). A state
 * and a reference to another node name nothing.
 */
export const environmentShownWords = Object.freeze({
  name(environment: Pick<Environment, "attributes">, attributes: EnvironmentNodeAttributeMap): string | undefined {
    return textOf(environment, attributes, (format) => format === "quoted") ?? textOf(environment, attributes, (format) => format !== "value");
  },
  kind(environment: Pick<Environment, "attributes">, attributes: EnvironmentNodeAttributeMap): string | undefined {
    return textOf(environment, attributes, (format) => format === "value");
  }
});

function textOf(environment: Pick<Environment, "attributes">, attributes: EnvironmentNodeAttributeMap, format: (format: EnvironmentNodeModelFormat | undefined) => boolean): string | undefined {
  for (const [name, declaration] of Object.entries(environment.attributes)) {
    if (declaration.showToModel === false || declaration.state !== undefined || isEnvironmentNodeReference(declaration) || !format(declaration.modelFormat)) continue;
    const value = Object.hasOwn(attributes, name) ? attributes[name] : undefined;
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return undefined;
}
