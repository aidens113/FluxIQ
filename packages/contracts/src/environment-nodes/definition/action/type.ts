import type { ZodObject, ZodRawShape } from "zod";
import type { FluxNodeActClass } from "../../../fluxnode/spec/index.ts";

/** One thing a client can do in its environment. Core registers it as the node `<environment id>.<action name>`, which the model runs through `core.run_node`. */
export type EnvironmentAction = {
  /** What the model reads. */
  description: string;
  /** Node-id parameters use `environmentNodeId()`. */
  params: ZodObject<ZodRawShape>;
  /** What comes back: the new view (default) or data. */
  returns?: "view" | "data";
  /** Set when the action itself is lasting, whatever it targets. */
  lasting?: FluxNodeActClass;
};
