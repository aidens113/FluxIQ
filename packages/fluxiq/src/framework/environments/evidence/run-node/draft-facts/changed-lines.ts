import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeEvidence, environmentNodesContradict } from "../../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentLine, type EnvironmentLinePart } from "./line.ts";
import { environmentMovedView } from "./moved.ts";
import { environmentWordsRose } from "./rose.ts";
import { environmentShownNodes } from "./shown-nodes.ts";

type Changed = NonNullable<NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>["changed"]>;

/** The most lines a statement says, which is the most Core reads. */
const MOST_LINES = 16;
/** What tells most first, for a statement that says only some. */
const ORDER = ["rose", "reads", "appeared", "went"] as const;

/**
 * What an act changed on the view it stayed on, as the draft statement says it,
 * in the words the view writes: a line whose words are otherwise (`reads`, or
 * `rose` where one number went up), and a line that only says something, with no
 * action on it, that `appeared` or `went`. Whether a flag is set is no line, and
 * neither is a state that did not rise, nor the acted-on node's own state: what
 * an act puts into its target is the act. Nothing for an act that moved the
 * view. The views are given without what changes by itself.
 */
export function environmentChangedLines(environment: Environment, views: { before: EnvironmentView; after: EnvironmentView }, targets: readonly EnvironmentNode[]): Changed | undefined {
  if (environmentMovedView(environment, views.before, views.after)) return undefined;
  const before = environmentShownNodes(views.before);
  const after = environmentShownNodes(views.after);
  const standing = new Map(before.map((node) => [node.ref, node]));
  const actedOn = new Set(targets.map((node) => node.ref));
  const lines: Changed = [];
  const paired = new Set<EnvironmentNode>();
  const alone: EnvironmentNode[] = [];
  for (const node of after) {
    const was = standing.get(node.ref);
    if (was === undefined || environmentNodesContradict(evidence(environment, was), evidence(environment, node))) {
      alone.push(node);
      continue;
    }
    paired.add(was);
    lines.push(...changedParts(environment, was, node, actedOn.has(node.ref)));
  }
  const left = before.filter((node) => !paired.has(node));
  // The client names some nodes anew each time: a line that reads the same on both sides neither came nor went.
  const gone = counted(environment, left);
  for (const node of alone) {
    const words = saying(environment, node);
    if (words !== undefined && !gone.take(words)) lines.push({ words, how: "appeared" });
  }
  const came = counted(environment, alone);
  for (const node of left) {
    const words = saying(environment, node);
    if (words !== undefined && !came.take(words)) lines.push({ words, how: "went" });
  }
  if (paired.size === 0 && lines.length > 0) return undefined;
  const told = ORDER.flatMap((how) => lines.filter((line) => line.how === how)).slice(0, MOST_LINES);
  return told.length === 0 ? undefined : told;
}

/** The lines of one node that read otherwise: its changed parts, each with the label it stands under. */
function changedParts(environment: Environment, was: EnvironmentNode, now: EnvironmentNode, actedOn: boolean): Changed {
  const parts = environmentLine.parts(environment, now);
  const before = new Map(environmentLine.parts(environment, was).map((part) => [part.name, part]));
  return parts.flatMap((part) => {
    const old = before.get(part.name);
    if (old === undefined || old.text === part.text || typeof now.attributes[part.name] === "boolean") return [];
    const rose = environmentWordsRose(environmentLine.words(old), environmentLine.words(part));
    if (part.state && (actedOn || !rose)) return [];
    const words = wordsThrough(parts, part);
    return words.trim() === "" ? [] : [{ words, how: rose ? "rose" as const : "reads" as const }];
  });
}

/** A part's words as its line writes them: its own for a label, else from the label before it through the part, so the words name what changed. */
function wordsThrough(parts: readonly EnvironmentLinePart[], part: EnvironmentLinePart): string {
  if (part.label) return environmentLine.words(part);
  const at = parts.indexOf(part);
  const label = parts.slice(0, at).filter((each) => each.label).at(-1);
  return label === undefined ? part.text : parts.slice(parts.indexOf(label), at + 1).map((each) => each.text).join(" ");
}

/** What a node that offers no action says, or nothing. */
function saying(environment: Environment, node: EnvironmentNode): string | undefined {
  return (node.actions ?? []).length > 0 ? undefined : environmentLine.label(environment, node);
}

/** How many of `nodes` say each thing; `take` takes one away and says whether there was one. */
function counted(environment: Environment, nodes: readonly EnvironmentNode[]): { take(words: string): boolean } {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const words = saying(environment, node);
    if (words !== undefined) counts.set(words, (counts.get(words) ?? 0) + 1);
  }
  return {
    take(words) {
      const count = counts.get(words) ?? 0;
      if (count > 0) counts.set(words, count - 1);
      return count > 0;
    }
  };
}

function evidence(environment: Environment, node: EnvironmentNode): ReturnType<typeof environmentNodeEvidence> {
  return environmentNodeEvidence(environment, node);
}
