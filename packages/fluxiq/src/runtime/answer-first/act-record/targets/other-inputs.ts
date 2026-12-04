// The acts of the record a call is not, but is close to: the same class of lasting act, on the same control, sent with
// other inputs. A collaborator of `./known-targets.ts`.
//
// **Why it is not simply another act.** An option given or left out, a message worded anew or another amount reads as
// another call, and may be the first one made again. So where the first may have happened, the call waits for the look
// any act in doubt waits for. Where it landed, the model is told so once, and the call runs after a look made since:
// a person may well ask for two messages, so it is never refused for good, and each landing is told once.
//
// **The same control** is the environment's word on it (`AutomationStudioAttemptActTargets.matches`), a label that
// carries a count or a price the same label whatever its figure, or the id both calls name while it lasts. An action
// that takes no node is its own control. A call that carries its row is about that row alone, an act on another row or
// in another place is another thing, and two controls known to be on different items are two (`standsApart`).
//
// Who was told, and what has been looked at since, is in memory: a model that starts over is told again.

import type { AutomationStudioAttemptActClass } from "@fluxiq/contracts/automation";
import type { AutomationStudioAttemptActCall, AutomationStudioAttemptActEntry } from "../contracts.ts";
import type { AutomationStudioAttemptActTargetForm } from "./target-form.ts";
import type { AutomationStudioAttemptActTargetRead } from "./target-read.ts";

type Entry = AutomationStudioAttemptActEntry;

/** What the record knows of one call: its classes, the forms of its targets, the rows it is on and the place in hand. */
type AutomationStudioAttemptActClose = {
  classes: readonly AutomationStudioAttemptActClass[];
  forms: readonly AutomationStudioAttemptActTargetForm[];
  rows: readonly string[];
  path: string | undefined;
};

/** What this asks of the known targets. */
type Known = {
  entries(): readonly Entry[];
  read(call: AutomationStudioAttemptActCall): AutomationStudioAttemptActTargetRead | undefined;
  madeBy(entry: Entry): readonly AutomationStudioAttemptActCall[];
  sameControl(one: AutomationStudioAttemptActTargetForm, other: AutomationStudioAttemptActTargetForm): boolean;
  standsApart(call: AutomationStudioAttemptActCall, entry: Entry): boolean;
};

export class AutomationStudioAttemptActOtherInputs {
  private readonly known: Known;
  /** The landed acts a call was held for, so the model was told of them; and those of them a look followed. */
  private readonly told = new Set<Entry>();
  private readonly seen = new Set<Entry>();

  constructor(known: Known) {
    this.known = known;
  }

  /** Every act of the record the call is close to (header). */
  of(call: AutomationStudioAttemptActCall, close: AutomationStudioAttemptActClose): Entry[] {
    const read = call.row === undefined && close.classes.length > 0 ? this.known.read(call) : undefined;
    if (!read) return [];
    return this.known.entries().filter((entry) => entry.actions.includes(call.actionId)
      && entry.classes.some((held) => close.classes.includes(held))
      && (entry.placePath === undefined || close.path === undefined || entry.placePath === close.path)
      && (entry.rows.length === 0 || close.rows.length === 0 || close.rows.some((row) => entry.rows.includes(row)))
      && this.onOneControl(call, read, close.forms, entry)
      && !this.known.standsApart(call, entry));
  }

  /** The landed act among `entries` the model has not been told of and looked since, which it is told of now. */
  holds(entries: readonly Entry[]): Entry | undefined {
    const unseen = entries.filter((entry) => entry.state === "landed" && !this.seen.has(entry));
    for (const entry of unseen) this.told.add(entry);
    return unseen[0];
  }

  /** An observation ran. */
  looked(): void {
    for (const entry of this.told) this.seen.add(entry);
  }

  /** `entry` was made, or made once more: what was seen before says nothing of it now. */
  made(entry: Entry): void {
    this.told.delete(entry);
    this.seen.delete(entry);
  }

  private onOneControl(call: AutomationStudioAttemptActCall, read: AutomationStudioAttemptActTargetRead, forms: readonly AutomationStudioAttemptActTargetForm[], entry: Entry): boolean {
    const ids = Object.entries(read.ids);
    if (ids.length === 0 && Object.keys(read.nodes).length === 0) return !entry.targets?.length && entry.handleKeys.length === 0;
    if (forms.some((form) => entry.targets?.some((other) => this.known.sameControl(form, other)))) return true;
    return ids.length > 0 && this.known.madeBy(entry).some((by) => by.actionId === call.actionId && ids.every(([path, id]) => this.known.read(by)?.ids[path] === id));
  }
}
