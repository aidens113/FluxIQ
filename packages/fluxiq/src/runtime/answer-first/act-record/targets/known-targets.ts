// What the record knows of the nodes an environment's acts were on (t1134). A collaborator of `../record.ts`: the
// record holds the acts, this reads their targets through the environment's own port (`./targets.ts`).
//
// **An act's target is the node, not where it stood.** A saved step holds its target as an identity record, with every
// attribute the node sent, its place and box among them. Read as plain inputs, the same control at another place was
// another act, and a landed one was made again. So a call's saved nodes are read as evidence of which node each is,
// place and box left out, and held as a form (`./target-form.ts`) beside the act's keys. A call whose form the
// environment's weights cannot tell from an act's answers to that act's key too, and everything after that is keys.
// Where the weights cannot tell two nodes apart they are held as one: a refused act can be brought back, a lasting act
// done twice cannot.
//
// **An id holds for one run.** So it is a handle: an identity while it lasts, and gone from what the next attempt
// carries (`../seed.ts`). Two calls the weights cannot tell apart are two acts where the id an act was made by still
// names another node of the view: the run itself then says they are two. That is in memory, as ids are.
//
// **The row it stands in.** Where the view says which item of a list the target is in, that sentence ties the act to
// a row as an answer's own sentence does. It is asked once per call, before the call is sent. And a read whose rows
// hold their own nodes says which row an act's node is the node of, whichever of the two came first.

import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioAttemptActCall, AutomationStudioAttemptActEntry } from "../contracts.ts";
import { automationStudioAttemptActDigest, automationStudioAttemptActId, automationStudioAttemptActHasTarget, automationStudioAttemptActOwnFields, automationStudioAttemptActRowIdentity, automationStudioAttemptActSaysHowItRuns, automationStudioAttemptActTargetKeys, type AutomationStudioAttemptActTargetKeys } from "../identity/index.ts";
import { AutomationStudioAttemptActRowTies } from "../row-ties.ts";
import type { AutomationStudioAttemptActNodeDigests, AutomationStudioAttemptActTargetForm } from "./target-form.ts";
import type { AutomationStudioAttemptActNodeEvidence, AutomationStudioAttemptActTargetRead } from "./target-read.ts";
import type { AutomationStudioAttemptActTargets } from "./targets.ts";

/** Where an item stands in its list, which says nothing of which item it is. */
const ITEM_PLACE = /^item \d+\/\d+ /u;

type Ids = Readonly<Record<string, string>>;
/** The keys a call answers to, with the form of its saved nodes. */
type Keys = AutomationStudioAttemptActTargetKeys & { forms?: AutomationStudioAttemptActTargetForm[] };

export class AutomationStudioAttemptActKnownTargets {
  private readonly targets: AutomationStudioAttemptActTargets | undefined;
  private readonly entries: () => readonly AutomationStudioAttemptActEntry[];
  /** The calls each act of this run was made by, that named a node by an id (header). */
  private readonly madeBy = new WeakMap<AutomationStudioAttemptActEntry, AutomationStudioAttemptActCall[]>();
  /** The acts each call was found to be no repeat of before it was sent, by the ids alone: what it does may take them out of the view. */
  private readonly apart = new WeakMap<AutomationStudioAttemptActCall, Set<AutomationStudioAttemptActEntry>>();
  /** The rows of every read of this attempt that hold nodes. */
  private readonly reads: Array<Array<{ row: string; nodes: AutomationStudioAttemptActNodeDigests[] }>> = [];
  /** What each call's target stood in before it was sent (header). */
  private readonly items = new WeakMap<AutomationStudioAttemptActCall, { said: string | undefined }>();

  constructor(targets: AutomationStudioAttemptActTargets | undefined, entries: () => readonly AutomationStudioAttemptActEntry[]) {
    this.targets = targets;
    this.entries = entries;
  }

  /** The keys of a call, and those of every act whose target it cannot be told from (header). */
  keysOf(actionId: string, parameters: JsonObject): Keys {
    const read = this.targets?.read(actionId, parameters);
    if (!read) return automationStudioAttemptActTargetKeys(actionId, parameters);
    const keys = readKeys(actionId, read);
    const [form] = keys.forms ?? [];
    if (!form) return keys;
    const held = this.entries().flatMap((entry) => entry.targets ?? []).filter((other) => this.same(form, other)).map(({ key }) => key);
    const wholeKeys = [...new Set([...keys.wholeKeys, ...held])];
    return { ...keys, keys: [...new Set([...keys.keys, ...held])], wholeKeys, placeKeys: wholeKeys };
  }

  /** A row as the record reads it: the nodes it holds without where they stood. */
  row<Row extends JsonObject | undefined>(row: Row): Row {
    return row === undefined || !this.targets ? row : this.targets.row(row) as Row;
  }

  /** Every class a call declares, and those the environment says of it. */
  consequencesOf(call: AutomationStudioAttemptActCall): readonly string[] {
    const own = this.targets?.consequences(call.actionId, call.foreseen?.parameters ?? call.parameters) ?? [];
    return own.length === 0 ? call.consequences : [...new Set([...call.consequences, ...own])];
  }

  /** Whether a call names something to act on. */
  hasTarget(call: AutomationStudioAttemptActCall): boolean {
    const read = this.targets?.read(call.actionId, call.parameters);
    return read ? Object.keys(read.ids).length > 0 || Object.keys(read.nodes).length > 0 : automationStudioAttemptActHasTarget(call.parameters);
  }

  /** The sentence naming what a call's target stands in, as the view said it before the call was sent. */
  itemOf(call: AutomationStudioAttemptActCall): string | undefined {
    const known = this.items.get(call) ?? { said: this.targets?.item(call.actionId, call.parameters) };
    this.items.set(call, known);
    return known.said;
  }

  /** `entry` was made by this call. */
  noteMade(entry: AutomationStudioAttemptActEntry, call: AutomationStudioAttemptActCall): void {
    if (Object.keys(this.idsOf(call)).length > 0) this.madeBy.set(entry, [...(this.madeBy.get(entry) ?? []), call]);
  }

  /** Whether the node an act was on is known to be another than the one a call names (header), as it first was for that call. */
  standsApart(call: AutomationStudioAttemptActCall, entry: AutomationStudioAttemptActEntry): boolean {
    const known = this.apart.get(call);
    if (known?.has(entry)) return true;
    const made = this.madeBy.get(entry) ?? [];
    const isApart = Object.entries(this.idsOf(call)).some(([path, id]) => {
      const named = made.map((by) => this.idsOf(by)[path]);
      return !named.includes(id) && made.some((by, at) => named[at] !== undefined && this.targets!.stands(named[at]!) && this.itemDecides(entry, by, call));
    });
    if (isApart) this.apart.set(call, (known ?? new Set()).add(entry));
    return isApart;
  }

  /** `id`, or one of its own where another act on a node like this one has it: two acts are never one by their ids (`../seed.ts`). */
  idOfItsOwn(id: string): string {
    const taken = new Set(this.entries().map((entry) => entry.id));
    let own = id;
    for (let nth = 2; taken.has(own); nth += 1) own = automationStudioAttemptActId({ key: id, row: String(nth) });
    return own;
  }

  /** The rows of one read, for knowing which of them an act's node is the node of (header). */
  noteRows(rows: readonly JsonObject[]): void {
    const { targets } = this;
    if (!targets) return;
    const read = rows.flatMap((row) => {
      const identity = automationStudioAttemptActRowIdentity(targets.row(row));
      return identity === undefined ? [] : [{ row: identity, nodes: targets.rowNodes(row).map(digestsOf) }];
    });
    if (read.some(({ nodes }) => nodes.length > 0)) this.reads.push(read);
  }

  /** The rows read whose own node these forms are on. A read where every row's node may be it says nothing of which. */
  rowsOf(forms: readonly AutomationStudioAttemptActTargetForm[] | undefined): string[] {
    if (!forms?.length) return [];
    const isOn = (nodes: readonly AutomationStudioAttemptActNodeDigests[]) => forms.some(({ actionId, nodes: on }) => Object.values(on).some((node) => nodes.some((other) => this.sameNode(actionId, node, other))));
    return [...new Set(this.reads.flatMap((read) => {
      const found = read.filter(({ nodes }) => isOn(nodes));
      return found.length < read.length || read.length === 1 ? found.map(({ row }) => row) : [];
    }))];
  }

  /** An act answers to these forms of its targets too. */
  hold(entry: AutomationStudioAttemptActEntry, forms: readonly AutomationStudioAttemptActTargetForm[]): void {
    const held = [...new Map([...(entry.targets ?? []), ...forms].map((form) => [form.key, form])).values()];
    if (held.length > 0) entry.targets = held;
  }

  private idsOf(call: AutomationStudioAttemptActCall): Ids {
    return this.targets?.read(call.actionId, call.parameters)?.ids ?? {};
  }

  /**
   * Whether the item of a list the act's id now stands in is more like the one it was made in than the item `call` is
   * in: twins of one list that changed places may have changed ids with them. An act made in no item is told by its id.
   */
  private itemDecides(entry: AutomationStudioAttemptActEntry, by: AutomationStudioAttemptActCall, call: AutomationStudioAttemptActCall): boolean {
    if (!entry.actedOnWords) return true;
    const acted = new Set(entry.actedOnWords);
    const like = (said: string | undefined) => said === undefined ? 0 : AutomationStudioAttemptActRowTies.wordsOf(said.replace(ITEM_PLACE, "")).filter((word) => acted.has(word)).length;
    return like(this.targets!.item(by.actionId, by.parameters)) > like(this.itemOf(call));
  }

  private same(one: AutomationStudioAttemptActTargetForm, other: AutomationStudioAttemptActTargetForm): boolean {
    const paths = Object.keys(one.nodes);
    if (one.actionId !== other.actionId || one.inputs !== other.inputs || paths.length !== Object.keys(other.nodes).length) return false;
    return paths.every((path) => Object.hasOwn(other.nodes, path) && this.sameNode(one.actionId, one.nodes[path]!, other.nodes[path]!));
  }

  private sameNode(actionId: string, one: AutomationStudioAttemptActNodeDigests, other: AutomationStudioAttemptActNodeDigests): boolean {
    const both = Object.keys(one).filter((name) => Object.hasOwn(other, name));
    const differ = both.filter((name) => one[name]!.digest !== other[name]!.digest);
    return this.targets!.same(actionId, { agree: both.filter((name) => !differ.includes(name)), differ, exactDiffers: differ.some((name) => one[name]!.exact === true || other[name]!.exact === true), held: [Object.keys(one), Object.keys(other)] });
  }
}

function digestsOf(evidence: AutomationStudioAttemptActNodeEvidence): AutomationStudioAttemptActNodeDigests {
  return Object.fromEntries(Object.entries(evidence).map(([name, { text, exact }]) => [name, { digest: automationStudioAttemptActDigest(text), ...(exact ? { exact } : {}) }]));
}

/** The keys of one read call: its saved nodes and inputs, or, where it names a node by an id, that. */
function readKeys(actionId: string, read: AutomationStudioAttemptActTargetRead): Keys {
  const inputs = automationStudioAttemptActOwnFields(Object.fromEntries(Object.entries(read.inputs).filter(([key]) => !automationStudioAttemptActSaysHowItRuns(key))));
  const nodes = Object.fromEntries(Object.entries(read.nodes).map(([path, evidence]) => [path, digestsOf(evidence)]));
  const [handle] = Object.values(read.ids);
  const named = Object.keys(nodes).length > 0;
  const key = automationStudioAttemptActDigest({ actionId, ids: read.ids, nodes, inputs });
  if (handle !== undefined) return { keys: [key], handleKeys: [key], handle, wholeKeys: [], placeKeys: [] };
  const controls = [...new Set(read.names.map((name) => automationStudioAttemptActDigest(name.trim().toLowerCase().replace(/\s+/gu, " "))))];
  return {
    keys: [key],
    handleKeys: [],
    wholeKeys: [key],
    placeKeys: [key],
    ...(named ? { fingerprinted: true as const, forms: [{ key, actionId, inputs: automationStudioAttemptActDigest(inputs), nodes }] } : {}),
    ...(controls.length > 0 ? { controls, says: read.names.join(" ") } : {})
  };
}
