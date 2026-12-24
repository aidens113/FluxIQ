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
  /** Shown to the model unless explicitly `false`. */
  showToModel?: boolean;
  /** Exposed to the symbolic reasoner unless explicitly `false`. Defaults to `true` even when `showToModel` is `false`. */
  exposeToReasoner?: boolean;
  /**
   * When shown: `name="value"` (default), the value alone (quoted unless it is one plain word), `"value"`, `flag` (the bare name when true, nothing when
   * false), or `node` (the value is another node's `ref`, or a list of them, read as that node's Core id).
   */
  modelFormat?: EnvironmentNodeModelFormat;
  /**
   * It says how the node is now, not which node it is: what an act changes and a
   * later visit finds otherwise (whether a switch is on, what a field holds, a
   * count). A state never counts toward identity, so it takes no weight and no
   * place in `identity.idFrom`. `"chosen"` is a state that, when true, says the
   * node stands chosen (checked, selected, switched on), which Core reads to
   * tell a press that flipped it from one that did not; `true` is any other.
   */
  state?: true | "chosen";
};
