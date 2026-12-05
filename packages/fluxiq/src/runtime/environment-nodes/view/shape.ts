import { isEnvironmentNodeReference, type EnvironmentNode, type EnvironmentNodeAttributeDeclaration, type EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { shownEnvironmentAttributes } from "./shown-attributes.ts";

/**
 * What kind of node this is, as a reader tells kinds apart: siblings of one
 * shape side by side are entries of one list.
 *
 * - Its kind is the bare word its line begins with: the value of the first
 *   attribute the table shows in the `value` format, whatever it is called
 *   (`row`, `button`). A node without one is told by the names of the attributes
 *   it shows.
 * - The actions it offers count.
 * - Its words do not, nor how it stands now (a `flag`, a `state`, a reference to
 *   another node), nor what is beneath it: one entry of a list has a badge and
 *   another has none, one is chosen, one is out of stock, and they are entries
 *   of one list all the same.
 */
export function environmentNodeShape(node: EnvironmentNode, attributes: EnvironmentNodeAttributes): string {
  const shown = shownEnvironmentAttributes(node, attributes).filter(({ name }) => !saysHowItStands(attributes[name]!));
  const kindName = Object.keys(attributes).find((name) => isKind(attributes[name]!));
  const kind = shown.find(({ name }) => name === kindName)?.value;
  return JSON.stringify({ ...(kind === undefined ? { shows: shown.map(({ name }) => name) } : { kind }), actions: node.actions ?? [] });
}

const isKind = (declaration: EnvironmentNodeAttributeDeclaration): boolean => declaration.showToModel !== false && declaration.modelFormat === "value" && !saysHowItStands(declaration);

/** It says how the node is now, not which kind it is. */
const saysHowItStands = (declaration: EnvironmentNodeAttributeDeclaration): boolean => declaration.modelFormat === "flag" || declaration.state !== undefined || isEnvironmentNodeReference(declaration);
