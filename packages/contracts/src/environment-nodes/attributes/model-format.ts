/**
 * How a shown attribute reads: `name="value"`, the value alone (quoted unless it
 * is one plain word), `"value"`, or, for a true-or-false attribute, its bare name when true and nothing when false
 * (`flag`; a value that is not true or false is written as `named` writes it).
 *
 * `node` says the attribute's value is the `ref` of another node of the same
 * view, or a list of them, and it reads as the attribute's name and that node's
 * Core id (`covered-by [n4f2]`), never the ref; a ref no node of the view has
 * writes nothing. Such an attribute says how nodes stand to one another, not
 * what this one is, so it never counts toward identity.
 */
export const ENVIRONMENT_NODE_MODEL_FORMATS = ["named", "value", "quoted", "flag", "node"] as const;

export type EnvironmentNodeModelFormat = (typeof ENVIRONMENT_NODE_MODEL_FORMATS)[number];
