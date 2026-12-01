/** How a shown attribute reads: `name="value"`, the value alone, or `"value"`. */
export const ENVIRONMENT_NODE_MODEL_FORMATS = ["named", "value", "quoted"] as const;

export type EnvironmentNodeModelFormat = (typeof ENVIRONMENT_NODE_MODEL_FORMATS)[number];
