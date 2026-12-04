import { isEnvironmentNodeReference, type Environment, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { writtenEnvironmentAttributes } from "../../../../../runtime/environment-nodes/index.ts";

/** One shown attribute of a node as its line in the view writes it, its value screened; `state` when its declaration says it is one. */
export type EnvironmentLinePart = { name: string; text: string; label: boolean; state: boolean };

type Attributes = Pick<Environment, "attributes">;

/** A node's line as the view writes it, in words. */
export const environmentLine = Object.freeze({
  /** The line in pieces, in the order the view writes them. References to other nodes are ids, not words, and are left out. */
  parts(environment: Attributes, node: EnvironmentNode): EnvironmentLinePart[] {
    return Object.entries(environment.attributes).flatMap(([name, declaration]) => {
      if (isEnvironmentNodeReference(declaration)) return [];
      const [text] = writtenEnvironmentAttributes(node, { [name]: declaration }, () => undefined);
      if (text === undefined) return [];
      return [{ name, text, label: declaration.modelFormat === "quoted" && typeof node.attributes[name] === "string" && declaration.state === undefined, state: declaration.state !== undefined }];
    });
  },
  /** A part's own words: a label without the quotes its line writes around it. */
  words(part: EnvironmentLinePart): string {
    return part.label ? part.text.slice(1, -1) : part.text;
  },
  /** The words a line is known by: its label, or nothing where it has none. */
  label(environment: Attributes, node: EnvironmentNode): string | undefined {
    return environmentLine.parts(environment, node).filter((part) => part.label).map(environmentLine.words).find((words) => words.trim() !== "");
  }
});
