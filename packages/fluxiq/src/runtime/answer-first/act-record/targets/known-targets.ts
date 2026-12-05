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
// carries (`../seed.ts`). An id says which control a call is on, never that the control is for something else: one view
// may show one act's control twice. So two calls the weights cannot tell apart are two acts only where the id an act was
// made by still names a node of the view and the view shows the two in items of a list that read otherwise. Each call
// is judged once, before it is sent, since what it does may change the view. That is in memory, as ids are.
//
// **The row it stands in.** Where the view says which item of a list the target is in, that sentence ties the act to
// a row as an answer's own sentence does. It is asked once per call, before the call is sent. And a read whose rows
// hold their own nodes says which row an act's node is the node of, whichever of the two came first.

import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioIsStepRunParameter } from "../../../flow-authoring/bootstrap/run-parameters/index.ts";
import type { AutomationStudioAttemptActCall, AutomationStudioAttemptActEntry } from "../contracts.ts";
import { automationStudioAttemptActDigest, automationStudioAttemptActId, automationStudioAttemptActHasTarget, automationStudioAttemptActRowIdentity, automationStudioAttemptActTargetKeys, type AutomationStudioAttemptActTargetKeys } from "../identity/index.ts";
import { AutomationStudioAttemptActRowTies } from "../row-ties.ts";
import type { AutomationStudioAttemptActNodeDigests, AutomationStudioAttemptActTargetForm } from "./target-form.ts";
import type { AutomationStudioAttemptActNodeEvidence, AutomationStudioAttemptActTargetRead } from "./target-read.ts";
import { AutomationStudioAttemptActOtherInputs } from "./other-inputs.ts";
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
  /** Whether each act was found to be on another thing than a call, as it was before that call was sent (header). */
  private readonly apart = new WeakMap<AutomationStudioAttemptActCall, Map<AutomationStudioAttemptActEntry, boolean>>();
  /** The rows of every read of this attempt that hold nodes. */
  private readonly reads: Array<Array<{ row: string; nodes: AutomationStudioAttemptActNodeDigests[] }>> = [];
  /** What each call's target stood in before it was sent (header). */
  private readonly items = new WeakMap<AutomationStudioAttemptActCall, { said: string | undefined }>();
  /** The acts a call is close to: on the same control, with other inputs (`./other-inputs.ts`). */
  readonly others = new AutomationStudioAttemptActOtherInputs({
    entries: () => this.entries(),
    read: (call) => this.targets?.read(call.actionId, call.parameters),
    madeBy: (entry) => this.madeBy.get(entry) ?? [],
    sameControl: (one, other) => this.sameControl(one, other),
    standsApart: (call, entry) => this.standsApart(call, entry)
  });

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
    this.others.made(entry);
    if (Object.keys(this.idsOf(call)).length > 0) this.madeBy.set(entry, [...(this.madeBy.get(entry) ?? []), call]);
  }

  /** Whether the node an act was on is known to be another thing than the one a call names (header), as it first was for that call. */
  standsApart(call: AutomationStudioAttemptActCall, entry: AutomationStudioAttemptActEntry): boolean {
    const known = this.apart.get(call) ?? new Map<AutomationStudioAttemptActEntry, boolean>();
    const judged = known.get(entry) ?? this.namedOtherwise(call, entry).some((by) => this.inAnotherItem(entry, by, call));
    this.apart.set(call, known.set(entry, judged));
    return judged;
  }

  /** Whether a call names another node than the act `id` was made on, one that still stands beside it: the two read alike. */
  isTwin(call: AutomationStudioAttemptActCall, id: string): boolean {
    const entry = this.entries().find((each) => each.id === id);
    return entry !== undefined && this.namedOtherwise(call, entry).length > 0;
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

  /** The rows read whose own node a call's target is: as it is sent, else as it is foreseen to run (`../record.ts`, "The row a target's own node is in"). */
  rowsOfCall(actionId: string, parameters: JsonObject, foreseen: readonly AutomationStudioAttemptActTargetForm[] | undefined): string[] {
    const sent = this.rowsOf(this.keysOf(actionId, parameters).forms);
    return sent.length > 0 ? sent : this.rowsOf(foreseen);
  }

  /** An act answers to these forms of its targets too. */
  hold(entry: AutomationStudioAttemptActEntry, forms: readonly AutomationStudioAttemptActTargetForm[]): void {
    const held = [...new Map([...(entry.targets ?? []), ...forms].map((form) => [form.key, form])).values()];
    if (held.length > 0) entry.targets = held;
  }

  private idsOf(call: AutomationStudioAttemptActCall): Ids {
    return this.targets?.read(call.actionId, call.parameters)?.ids ?? {};
  }

  /** The calls an act was made by whose id still names a node of the view, where `call` names one by an id the act was never made by. */
  private namedOtherwise(call: AutomationStudioAttemptActCall, entry: AutomationStudioAttemptActEntry): AutomationStudioAttemptActCall[] {
    const made = this.madeBy.get(entry) ?? [];
    return Object.entries(this.idsOf(call)).flatMap(([path, id]) => {
      const named = made.map((by) => this.idsOf(by)[path]);
      return named.includes(id) ? [] : made.filter((_by, at) => named[at] !== undefined && this.targets!.stands(named[at]!));
    });
  }

  /**
   * Whether the act's id and `call` stand in two items of a list that read otherwise, and the act's is the one more like
   * the item it was made in: twins of one list that changed places may have changed ids with them.
   */
  private inAnotherItem(entry: AutomationStudioAttemptActEntry, by: AutomationStudioAttemptActCall, call: AutomationStudioAttemptActCall): boolean {
    const [its, other] = [this.targets!.item(by.actionId, by.parameters), this.itemOf(call)].map((said) => said?.replace(ITEM_PLACE, ""));
    if (its === undefined || other === undefined || its === other) return false;
    const madeIn = this.items.get(by)?.said;
    const acted = new Set(entry.actedOnWords ?? (madeIn === undefined ? [] : AutomationStudioAttemptActRowTies.wordsOf(madeIn.replace(ITEM_PLACE, ""))));
    const like = (said: string) => AutomationStudioAttemptActRowTies.wordsOf(said).filter((word) => acted.has(word)).length;
    return like(its) > like(other);
  }

  private same(one: AutomationStudioAttemptActTargetForm, other: AutomationStudioAttemptActTargetForm): boolean {
    const paths = Object.keys(one.nodes);
    if (one.actionId !== other.actionId || one.inputs !== other.inputs || paths.length !== Object.keys(other.nodes).length) return false;
    return paths.every((path) => Object.hasOwn(other.nodes, path) && this.sameNode(one.actionId, one.nodes[path]!, other.nodes[path]!));
  }

  /** Whether two calls of one action are on the same control, whatever else they send (`./other-inputs.ts`): every node both name matches. */
  private sameControl(one: AutomationStudioAttemptActTargetForm, other: AutomationStudioAttemptActTargetForm): boolean {
    const both = Object.keys(one.nodes).filter((path) => Object.hasOwn(other.nodes, path));
    if (one.actionId !== other.actionId || both.length === 0) return false;
    return both.every((path) => {
      const [left, right] = [one.nodes[path]!, other.nodes[path]!];
      return this.sameNode(one.actionId, left, right) || this.targets!.matches(one.actionId, compared(left, right, (evidence) => evidence.uncounted ?? evidence.digest));
    });
  }

  private sameNode(actionId: string, one: AutomationStudioAttemptActNodeDigests, other: AutomationStudioAttemptActNodeDigests): boolean {
    return this.targets!.same(actionId, compared(one, other, ({ digest }) => digest));
  }
}

/** What two nodes hold in common and apart, each evidence read by `read`; one that reads as nothing on both sides tells nothing. */
function compared(one: AutomationStudioAttemptActNodeDigests, other: AutomationStudioAttemptActNodeDigests, read: (evidence: AutomationStudioAttemptActNodeDigests[string]) => string): Parameters<AutomationStudioAttemptActTargets["same"]>[1] {
  const both = Object.keys(one).filter((name) => Object.hasOwn(other, name));
  const differ = both.filter((name) => read(one[name]!) !== read(other[name]!));
  const agree = both.filter((name) => !differ.includes(name) && read(one[name]!) !== "");
  return { agree, differ, exactDiffers: differ.some((name) => one[name]!.exact === true || other[name]!.exact === true), held: [Object.keys(one), Object.keys(other)] };
}

function digestsOf(evidence: AutomationStudioAttemptActNodeEvidence): AutomationStudioAttemptActNodeDigests {
  return Object.fromEntries(Object.entries(evidence).map(([name, { text, exact, uncounted }]) => [name, {
    digest: automationStudioAttemptActDigest(text),
    ...(exact ? { exact } : {}),
    ...(uncounted === undefined ? {} : { uncounted: uncounted && automationStudioAttemptActDigest(uncounted) })
  }]));
}

/** What a call sends as its environment declares it: every name of it counts, whatever it is called, and a value is its words, since what is read back from text may come back as a number. */
function inputsAsSent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inputsAsSent);
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, inputsAsSent(item)]));
  return String(value).trim();
}

/** The keys of one read call: its saved nodes and inputs, or, where it names a node by an id, that. */
function readKeys(actionId: string, read: AutomationStudioAttemptActTargetRead): Keys {
  const inputs = inputsAsSent(Object.fromEntries(Object.entries(read.inputs).filter(([key]) => !automationStudioIsStepRunParameter(key))));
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
