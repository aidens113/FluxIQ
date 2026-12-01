import type { EnvironmentNodeCompare } from "../compare.ts";
import type { EnvironmentNodeModelFormat } from "./model-format.ts";

/** What the environment says about one attribute: its matching weight and whether the model sees it. */
export type EnvironmentNodeAttributeDeclaration = {
  /** How much it counts toward "the same node"; absent or 0 means not used for matching. */
  weight?: number;
  /** Inferred from the value when omitted. */
  compare?: EnvironmentNodeCompare;
  /**
   * For a `path` comparison: the characters that separate its segments, besides
   * whitespace. Absent means the neutral default (`/` and `.`); an environment
   * whose paths use other punctuation lists it here.
   */
  separators?: string;
  /** The model sees it; absent or false means never. */
  showToModel?: boolean;
  /** When shown: `name="value"` (default), the value alone, or `"value"`. */
  modelFormat?: EnvironmentNodeModelFormat;
};
