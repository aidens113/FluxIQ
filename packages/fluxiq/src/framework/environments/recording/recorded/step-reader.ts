import { environmentNodeSecretNames, isEnvironmentNodeReference, type Environment, type EnvironmentNode, type EnvironmentNodeAttributeDeclaration, type EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { screenedEnvironmentViewText, writtenEnvironmentAttributes } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioRecordedStepReader } from "../../../automation-service/nodes/index.ts";
import { environmentMappedAct } from "./mapped-act.ts";
import { environmentRecordedEvent } from "./event.ts";

/** The formats whose text names a node by itself (`../../evidence/hooks/call-words/node-words.ts`): what a step that puts a value in is labelled by. */
const NAMING = new Set(["quoted", "value"]);

/**
 * How a defined environment's recorded step reads to the build model
 * (`AutomationStudioRecordedStepReader`, Core's `service/instruction-led/recording-steps.ts`).
 * Every environment that records has one, made from what it declares: its
 * recording mapper says which action an event is and which of its parameters
 * are nodes; the action's parameters say whether the act put a value in; and
 * the attributes it shows the model are all a step is ever said with.
 *
 * - **Label.** Each node of the act, written as its line in a view writes it
 *   (`writtenEnvironmentAttributes`, each value screened), with no ref and no
 *   id: a node record names none, as an id holds for one run's views and the
 *   recording was made before the run. A state attribute says how the node was,
 *   not which node it is, and is left out. When the act puts a value in, only
 *   the node's naming words are written, so the value it took never is. An act
 *   on several nodes writes each after its parameter's path.
 * - **Role.** The node's kind in the environment's words: its first shown
 *   attribute written as a bare value.
 * - **Secret.** An act on a node that marks any attribute secret is withheld
 *   and only counted, as the recording withholds what was put into it.
 * - **Identity.** The words of every attribute that counts toward which node
 *   it is (a weight), shown or not, and of every one its label or role says, for
 *   Core's screen for secret and payment words. A value it holds that neither
 *   names it nor is written is none of them.
 *
 * An entry the mapper reads as no act (`environmentMappedAct`) describes
 * nothing the person did, and is left out uncounted.
 */
export function environmentRecordedStepReader(environment: Environment): AutomationStudioRecordedStepReader {
  const naming = declarations(environment, (declared) => NAMING.has(declared.modelFormat ?? "named"));
  const all = declarations(environment, () => true);
  return ({ entry }) => {
    if (entry.type !== "domain_event") return null;
    const event = environmentRecordedEvent(entry);
    const act = event === undefined ? null : environmentMappedAct(environment, event);
    if (act === null) return null;
    const nodes = Object.entries(act.nodes);
    const entersValue = carriesValue(act.params, new Set(Object.keys(act.nodes)), []);
    const role = nodes.length === 1 ? roleOf(environment, nodes[0]![1]) : undefined;
    const said = entersValue ? naming : all;
    const labelled = without(said, role?.name);
    const written = (node: EnvironmentNode): string => writtenEnvironmentAttributes(node, labelled, () => undefined).join(" ");
    const label = nodes.length === 1 ? written(nodes[0]![1]) : nodes.map(([path, node]) => `${path}: ${written(node)}`).join("; ");
    return {
      secret: nodes.some(([, node]) => marksSecret(node)),
      identity: nodes.flatMap(([, node]) => identityWords(environment, node, said)),
      ...(label.trim() ? { label } : {}),
      ...(role ? { role: role.text } : {}),
      entersValue,
      undoes: false
    };
  };
}

/** The declared attributes that are no state, kept by `keep`. */
function declarations(environment: Environment, keep: (declared: EnvironmentNodeAttributeDeclaration) => boolean): EnvironmentNodeAttributes {
  return Object.fromEntries(Object.entries(environment.attributes).filter(([, declared]) => declared.state === undefined && keep(declared)));
}

function without(attributes: EnvironmentNodeAttributes, name: string | undefined): EnvironmentNodeAttributes {
  return name === undefined ? attributes : Object.fromEntries(Object.entries(attributes).filter(([each]) => each !== name));
}

/** The node's first shown attribute written as a bare value, screened: the kind of thing it is, and its name. */
function roleOf(environment: Environment, node: EnvironmentNode): { name: string; text: string } | undefined {
  const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
  for (const [name, declared] of Object.entries(environment.attributes)) {
    if (declared.showToModel === false || declared.state !== undefined || isEnvironmentNodeReference(declared) || declared.modelFormat !== "value") continue;
    if (!Object.hasOwn(node.attributes, name) || isSecret?.(name)) continue;
    const value = node.attributes[name];
    const text = typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
    if (text && screenedEnvironmentViewText(text) === text) return { name, text };
  }
  return undefined;
}

/** A `secret` that is not a list still marks the node secret, as the recorded act reads it (`./act.ts`). */
function marksSecret(node: EnvironmentNode): boolean {
  return node.secret !== undefined && (!Array.isArray(node.secret) || node.secret.length > 0);
}

function identityWords(environment: Environment, node: EnvironmentNode, said: EnvironmentNodeAttributes): string[] {
  const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
  return Object.entries(environment.attributes).flatMap(([name, declared]) => {
    if (declared.state !== undefined || isEnvironmentNodeReference(declared) || !Object.hasOwn(node.attributes, name) || isSecret?.(name)) return [];
    if (!((declared.weight ?? 0) > 0 || Object.hasOwn(said, name))) return [];
    const value = node.attributes[name];
    return typeof value === "string" ? [value] : [];
  });
}

/** Whether a parameter outside the act's nodes holds a value put in: text or a number. A flag, or nothing, puts none. */
function carriesValue(value: unknown, nodes: ReadonlySet<string>, at: readonly string[]): boolean {
  if (at.length > 0 && nodes.has(at.join("."))) return false;
  if (typeof value === "string" || typeof value === "number") return true;
  if (typeof value !== "object" || value === null) return false;
  return Array.isArray(value) ? value.some((item: unknown, index) => carriesValue(item, nodes, [...at, String(index)])) : Object.entries(value).some(([key, item]) => carriesValue(item, nodes, [...at, key]));
}
