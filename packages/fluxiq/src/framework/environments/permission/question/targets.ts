import { environmentNodeParamSites, type Environment, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioActionQuestionTarget } from "../../../../runtime/action-permissions/index.ts";
import { environmentNodeIdentityRecord, environmentNodeRules, screenedEnvironmentViewText, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentShownWords } from "../../targets/index.ts";

/** How much of one node's words a question says. The rest is counted, so a name cut here is never read as a whole one. */
const LONGEST = 900;

/** What the question says of a call's targets, and whether what they hold is nobody's to read. */
export type EnvironmentQuestionTargets = { targets: AutomationStudioActionQuestionTarget[]; private: boolean };

/**
 * Every node a call is on, in the order the action declares its parameters, in
 * the words the environment shows its model: a node's name and its kind, and for
 * one with no name, or with the name and kind of another in the view, the name
 * of what holds it. A target a row gives when the Flow runs is said as that.
 *
 * `private` says a value given with the call may be one no model is shown: a
 * target marks an attribute secret, as a recorded act on it is read
 * (`../../recording/`), or which node it is cannot be told from `view`.
 */
export function environmentQuestionTargets(environment: Environment, call: EnvironmentActionCall, view: EnvironmentView | undefined): EnvironmentQuestionTargets {
  const action = environment.actions[call.action];
  const sites = action === undefined ? [] : environmentNodeParamSites(action, call.params).map(({ path }) => path);
  const paths = [...sites, ...Object.keys(call.nodes).filter((path) => !sites.includes(path)).sort()];
  const rules = environmentNodeRules(environment);
  const placed = view === undefined ? [] : placedNodes(environment, rules, view.nodes);
  let hidden = false;
  const targets = paths.map((path): AutomationStudioActionQuestionTarget => {
    const attributes = Object.hasOwn(call.nodes, path) ? call.nodes[path] : undefined;
    if (attributes === undefined) {
      hidden = true;
      return { role: path, kind: environment.words.node, later: true };
    }
    const own = textOf(attributes);
    const same = placed.filter(({ text }) => text === own);
    if (same.length === 0 || same.some(({ node }) => marksSecret(node))) hidden = true;
    const name = nameOf(environment, attributes);
    const kind = kindOf(environment, attributes);
    const alike = placed.filter((each) => each.name === name && each.kind === kind).length > 1;
    const within = name === undefined || alike ? holderOf(same) : undefined;
    return { role: path, kind, ...(name === undefined ? {} : { name }), ...(within === undefined ? {} : { within }) };
  });
  return { targets, private: hidden };
}

/** A node of the view as the question may say it: its attributes but the secret ones, as one text, its name and kind, and what holds it. */
type Placed = { node: EnvironmentNode; text: string; name: string | undefined; kind: string; holder: Placed | undefined };

function placedNodes(environment: Environment, rules: EnvironmentNodeRules, roots: readonly EnvironmentNode[]): Placed[] {
  const found: Placed[] = [];
  const pending: { node: EnvironmentNode; holder: Placed | undefined }[] = roots.map((node) => ({ node, holder: undefined }));
  while (pending.length > 0) {
    const { node, holder } = pending.pop()!;
    const { attributes } = environmentNodeIdentityRecord(rules, node);
    const placed: Placed = { node, text: textOf(attributes), name: nameOf(environment, attributes), kind: kindOf(environment, attributes), holder };
    found.push(placed);
    for (const child of node.children ?? []) pending.push({ node: child, holder: placed });
  }
  return found;
}

/** The name of what holds the node, the nearest that has one; nothing where the nodes it could be are held by things of different names. */
function holderOf(same: readonly Placed[]): string | undefined {
  const names = new Set(same.map(({ holder }) => {
    for (let at = holder; at !== undefined; at = at.holder) if (at.name !== undefined) return at.name;
    return undefined;
  }));
  return names.size === 1 ? [...names][0] : undefined;
}

function nameOf(environment: Environment, attributes: EnvironmentNodeAttributeMap): string | undefined {
  const name = environmentShownWords.name(environment, attributes);
  if (name === undefined) return undefined;
  const letters = [...screenedEnvironmentViewText(name)];
  return letters.length > LONGEST ? `${letters.slice(0, LONGEST).join("")} (and ${letters.length - LONGEST} more characters)` : letters.join("");
}

function kindOf(environment: Environment, attributes: EnvironmentNodeAttributeMap): string {
  return environmentQuestionKind(environmentShownWords.kind(environment, attributes)) ?? environmentQuestionKind(environment.words.node) ?? "control";
}

/** A kind as a question says it: plain words, whatever the case or the joins of the value they are read from. */
function environmentQuestionKind(kind: string | undefined): string | undefined {
  const words = (kind ?? "").replace(/([a-z])([A-Z])/gu, "$1 $2").toLowerCase().replace(/[^a-z]+/gu, " ").trim().slice(0, 32).trim();
  return words === "" ? undefined : words;
}

function marksSecret(node: EnvironmentNode): boolean {
  const secret: unknown = node.secret;
  return secret !== undefined && (!Array.isArray(secret) || secret.length > 0);
}

/** A node's attributes as one text, whatever order they came in. */
function textOf(attributes: EnvironmentNodeAttributeMap): string {
  return JSON.stringify(Object.entries(attributes).sort(([one], [other]) => (one < other ? -1 : 1)).map(([name, value]) => [name, typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1)) : value]));
}
