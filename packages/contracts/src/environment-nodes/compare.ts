/** The seven ways an identity attribute is compared between two environment nodes. */
export const ENVIRONMENT_NODE_COMPARES = ["exact", "loose", "text", "path", "set", "pairs", "bounds"] as const;

export type EnvironmentNodeCompare = (typeof ENVIRONMENT_NODE_COMPARES)[number];
