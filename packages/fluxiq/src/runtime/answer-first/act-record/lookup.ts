// How a call is read into an identity and foreseen shape, and matched against held acts (`./record.ts`).
//
// A collaborator of `./record.ts`: the record holds the acts and manages their lifecycle; this reads each call's
// keys, rows and foreseen form — including resolving twin rows by the row whose own node a target is (WE-3,
// `./record.ts`, "The row a target's own node is in") — and judges whether an act answers to them.

import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioAttemptActCall, AutomationStudioAttemptActEntry, AutomationStudioAttemptActRecordData } from "./contracts.ts";
import { automationStudioAttemptActRowIdentity, automationStudioAttemptActRowSaysOnlyControl } from "./identity/index.ts";
import { AutomationStudioAttemptActRowTies as RowTies } from "./row-ties.ts";
import type { AutomationStudioAttemptActKnownTargets } from "./targets/index.ts";

type TargetKeys = ReturnType<AutomationStudioAttemptActKnownTargets["keysOf"]>;

/** `rows` are every row this call answers to, in every shape; `named` are those it says it is on itself (its row's own digest, the rows that printed its handle, or the row whose own node its target is), which an act made by this call is named by. */
export type AutomationStudioAttemptActIdentity = TargetKeys & { actionId: string; rows: string[]; named: string[] };

/** What a call's `foreseen` says, read: the frozen form's keys, the rows its words or node fit (`named`, as found, and `namedSame`, in every shape acted on), and those of the page in hand. */
export type AutomationStudioAttemptActForeseenRead = { actionId: string; frozen: TargetKeys | undefined; named: string[]; namedSame: ReadonlySet<string>; onPage: ReadonlySet<string> };

/** What the record gives its lookup: its acts, target reader, row ties, and current place. */
type Held = {
  entries: () => readonly AutomationStudioAttemptActEntry[];
  targets: AutomationStudioAttemptActKnownTargets;
  ties: RowTies;
  place: () => AutomationStudioAttemptActRecordData["place"];
};

export class AutomationStudioAttemptActLookup {
  private readonly held: Held;

  constructor(held: Held) {
    this.held = held;
  }

  /** A call's identity: its target keys, the rows it answers to in every shape, and those it names itself (including a row whose own node its target is). */
  identityOf(actionId: string, parameters: JsonObject, given: JsonObject | undefined): AutomationStudioAttemptActIdentity {
    const target = this.held.targets.keysOf(actionId, parameters);
    const row = this.held.targets.row(given);
    // A row that says only what its control says tells no row from another, and an act on it names none (`./same-row.ts`, header, 3).
    const ownRow = row === undefined || automationStudioAttemptActRowSaysOnlyControl(row, target.controls) ? undefined : automationStudioAttemptActRowIdentity(row);
    if (ownRow !== undefined) return { ...target, actionId, named: [ownRow], rows: this.held.ties.sameAs(row!) };
    const printed = target.handle !== undefined ? this.held.ties.ofHandle(target.handle) : [];
    // The row whose own node the target is names the row; the call still answers to its keys (`./record.ts`, "The row a target's own node is in").
    const named = printed.length > 0 ? printed : this.held.targets.rowsOf(target.forms);
    return { ...target, actionId, named, rows: [...new Set([...printed, ...this.held.ties.sameAsPrinted(printed, this.actedRows())])] };
  }

  /** A call's `foreseen`, read; none for a call that carries its row. Its words name rows only where no row's own node is its target (`./record.ts`, header). */
  foreseenOf(call: AutomationStudioAttemptActCall): AutomationStudioAttemptActForeseenRead | undefined {
    if (!call.foreseen || call.row !== undefined) return undefined;
    const { words, parameters } = call.foreseen;
    const frozen = parameters ? this.held.targets.keysOf(call.actionId, parameters) : undefined;
    const byNode = this.held.targets.rowsOfCall(call.actionId, call.parameters, frozen?.forms);
    // Asked whatever names the row: the item is read once, before the call is sent (`./targets/known-targets.ts`).
    const item = this.held.targets.itemOf(call);
    const sentence = [words, frozen?.says, item].filter(Boolean).join(" ");
    const named = byNode.length > 0 ? byNode : sentence ? this.held.ties.ofControlWords(RowTies.wordsOf(sentence)) : [];
    const acted = this.actedRows();
    const inShapes = (rows: readonly string[]) => new Set([...rows, ...this.held.ties.sameAsHeld(rows, acted)]);
    return { actionId: call.actionId, frozen, named, namedSame: inShapes(named), onPage: named.length > 0 ? new Set<string>() : inShapes(this.held.place()?.rows ?? []) };
  }

  /** The frozen form a call is foreseen to run with, as an act will answer to it. */
  foreseenForm(call: AutomationStudioAttemptActCall): AutomationStudioAttemptActIdentity | undefined {
    return call.foreseen?.parameters ? this.identityOf(call.actionId, call.foreseen.parameters, call.row) : undefined;
  }

  /** The rows a call is on, as far as it says: its own, a handle's a read printed, a node's row, or those its foreseen words fit. */
  pressedRows(call: AutomationStudioAttemptActCall, identity: AutomationStudioAttemptActIdentity): string[] {
    return identity.named.length > 0 ? identity.named : this.foreseenOf(call)?.named ?? [];
  }

  /** Whether an identity is this entry's act (`./record.ts`, header). */
  matches(entry: AutomationStudioAttemptActEntry, identity: AutomationStudioAttemptActIdentity): boolean {
    const sameKey = identity.keys.some((key) => entry.keys.includes(key));
    if (identity.rows.length === 0) return sameKey;
    if (entry.rows.length === 0) return identity.handleKeys.some((key) => entry.handleKeys.includes(key));
    if (!identity.rows.some((row) => entry.rows.includes(row)) || !entry.actions.includes(identity.actionId)) return false;
    if (sameKey) return true;
    // One press by hand and in a loop can run under different selectors, so a form that says nothing of its control is not two. Two fingerprints whose keys differ and that share no words are.
    // Where both say words, the words decide. Where only one does, the other is a thinner form of a control and may be this one, so it is held the same: a kind
    // word both shared ("button") was all that once held it so (`./tests/kind-is-no-control-word.test.ts`). Two that say none, both fingerprinted, are two (t869).
    if (entry.controls && identity.controls) return identity.controls.some((words) => entry.controls!.includes(words));
    if (entry.controls || identity.controls) return true;
    return !(entry.fingerprinted === true && identity.fingerprinted === true);
  }

  /** Whether what a call is foreseen to be is this entry's act (`./record.ts`, header). */
  matchesForeseen(entry: AutomationStudioAttemptActEntry, foreseen: AutomationStudioAttemptActForeseenRead): boolean {
    const path = this.held.place()?.path;
    const { frozen } = foreseen;
    const onAKey = frozen !== undefined && frozen.keys.some((key) => entry.keys.includes(key));
    const sameWords = frozen?.controls !== undefined && entry.controls !== undefined && frozen.controls.some((words) => entry.controls!.includes(words));
    if (entry.actions.includes(foreseen.actionId)) {
      if (entry.rows.some((row) => foreseen.namedSame.has(row)) && (onAKey || sameWords || !entry.controls || !frozen?.controls)) return true;
      if (entry.rows.some((row) => foreseen.onPage.has(row)) && (onAKey || sameWords)) return true;
    }
    if (!frozen || (entry.placePath !== undefined && path !== undefined && entry.placePath !== path)) return false;
    // Tied to another row than this act's, it is not this act, whatever address they share.
    if (entry.rows.length > 0 && (foreseen.namedSame.size > 0 || foreseen.onPage.size > 0)) return false;
    return (entry.rows.length === 0 ? [...frozen.keys, ...frozen.placeKeys] : frozen.wholeKeys).some((key) => entry.keys.includes(key));
  }

  /** Every row an act is on, the only rows another shape of a row can be done by. */
  private actedRows(): Set<string> {
    return new Set(this.held.entries().flatMap((entry) => entry.rows));
  }
}
