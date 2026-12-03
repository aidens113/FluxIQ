import type { EnvironmentNode, EnvironmentNodeAttributes, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { renderEnvironmentView } from "../../../runtime/environment-nodes/index.ts";

/** The node id or run id a rendered line opens with, after its indentation. */
const LINE_ID = /^( *)\[[^\]\s]+\] ?/u;
/** What a collapsed run's line key opens with, before its first node's id. */
const RUN_KEY = "run-";
/** Where a collapsed run's line starts saying how to see the rest of it. */
const SEE_MORE = " To see more,";

/**
 * A view as text with no ids: every line as a model reads it (shown attributes,
 * screened, and actions), and nothing a call could name a node by. Reading it
 * gives out no id and leaves every id the model was shown as it was, so a look
 * Core takes while the model works never moves what the model may name next.
 */
export function environmentPassiveViewText(view: EnvironmentView, attributes: EnvironmentNodeAttributes): string {
  const ids = new Map<EnvironmentNode, string>();
  const number = (nodes: readonly EnvironmentNode[]): void => {
    for (const node of nodes) {
      ids.set(node, String(ids.size));
      number(node.children ?? []);
    }
  };
  number(view.nodes);
  // A reference to another node is written as an id, and there is none to write.
  const rendering = renderEnvironmentView(view, ids, { attributes, idOfRef: () => undefined });
  const placed = new Set(ids.values());
  return rendering.lines.map(({ key, text }) => {
    const run = key.startsWith(RUN_KEY) && placed.has(key.slice(RUN_KEY.length));
    if (!run && !placed.has(key)) return text;
    const line = text.replace(LINE_ID, "$1");
    return run ? line.slice(0, line.indexOf(SEE_MORE)) : line;
  }).join("\n");
}
