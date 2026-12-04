import { z } from "zod";
import type { EnvironmentNode } from "./type.ts";

const bounds = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).strict();
const attributeValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()).readonly(),
  z.record(z.string()).readonly(),
  bounds
]);

/** A node's own members; what its `children` hold is read one node at a time below. */
const ownMembers = z.object({
  ref: z.string(),
  attributes: z.record(attributeValue),
  secret: z.array(z.string()).readonly().optional(),
  actions: z.array(z.string()).readonly().optional(),
  hidden: z.literal(true).optional(),
  children: z.array(z.unknown()).optional()
});

/** A node being read: its value, the children still to read, and where it sits, so a path is spelled out only when it is wanted. */
type Open = { value: object; read: EnvironmentNode; children: readonly unknown[]; next: number };

/**
 * A node and everything beneath it. The nodes are read over a list of the ones still open rather than by a schema that
 * calls itself, so how deep an environment nests its nodes never matters. Reading stops at the first node that is not
 * one, which is the node the issues name; a node holding itself is not one.
 */
export const environmentNodeSchema: z.ZodType<EnvironmentNode, z.ZodTypeDef, unknown> = z.unknown().transform((value, context): EnvironmentNode => {
  const open: Open[] = [];
  const opened = new Set<object>();
  const read = (from: unknown): EnvironmentNode | undefined => {
    const shaped = ownMembers.safeParse(from);
    const issues: readonly z.ZodIssue[] = !shaped.success
      ? shaped.error.issues
      : opened.has(from as object) ? [{ code: z.ZodIssueCode.custom, path: [], message: "a node cannot hold itself" }] : [];
    if (!shaped.success || issues.length > 0) {
      const above = open.flatMap((node) => ["children", node.next - 1]);
      for (const issue of issues) context.addIssue({ ...issue, path: [...above, ...issue.path] });
      return undefined;
    }
    const { children, ...own } = shaped.data;
    const node = (children === undefined ? own : { ...own, children: [] }) as EnvironmentNode;
    opened.add(from as object);
    open.push({ value: from as object, read: node, children: children ?? [], next: 0 });
    return node;
  };
  const root = read(value);
  if (root === undefined) return z.NEVER;
  for (let node = open.at(-1); node !== undefined; node = open.at(-1)) {
    if (node.next === node.children.length) {
      open.pop();
      opened.delete(node.value);
      continue;
    }
    const child = read(node.children[node.next++]);
    if (child === undefined) return z.NEVER;
    node.read.children!.push(child);
  }
  return root;
});
