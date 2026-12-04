import type { EnvironmentNode } from "../node/index.ts";

/** A node as a row holds it, in a column declared `node`: what it is, without the client's `ref`, and which of its attributes are secret. */
export type EnvironmentDataNode = Pick<EnvironmentNode, "attributes" | "secret">;
