// The one act record of an attempt (plan D6; the rule is the user's: a lasting act
// is never repeated, and retrying never means repeating one).
//
// Four records hold acts today and none is shared (`./mergers/`). This one is carried
// across every round of an attempt and persisted, so a fresh round, a change of
// approach and the first real run after the attempt all see what already happened.
//
// **What it refuses (`admit`).** A call that is the same act as one a call declared:
//
//   landed            refused as done, no dispatch.
//   effect unknown    refused every time, and no look opens it (`unknown`, below).
//   may_have_landed   refused until an observation ran after a refusal (`looked`, below):
//                     the retry is then not blind. Its state stays until a call settles it.
//   anything else     runs; one on an act's own control with other inputs after a look (`./targets/other-inputs.ts`).
//
// The repeat is refused whatever the repeat itself declared: a model told an act is done
// must not get it through by declaring nothing the second time.
//
// **A task that asks for an act several times** ("add three of this") has that many landings
// of the identical act, and the next is refused. How many comes from the person's request
// alone (`asked`, `../asked-count/`), read once at the act's first landing and kept, as loop
// detection reads `askedRepeats`, so the two agree and nothing a model says later raises it. A
// call about a row is one per row whatever is asked: a count there is another row's business.
// A landing whose effect is not known holds the act (`unknown`); only one the answer says happened uses up the count.
//
// **The disclosed limit (D6).** A press that declared nothing cannot be told from one
// that only opens a page. It is recorded `may_have_landed`, marked `undeclared`, shown to
// the model and the judge, and left out of a result's acts and out of every refusal. A
// repeat that looks different to the code is possible too: identity across stages is
// `./identity/target-keys.ts`'s best reading (an environment's nodes are `./targets/`'s), and the Lab's double-act oracle is what
// catches the rest. One whose answer says it changed something that stays is held all the
// same in a later attempt (`heldOnRepeat`, `./seed.ts`): refused until a look, and still left
// out of a result's acts.
//
// **The same act, on rows.** As the engine reads it
// (`engine/automation/lifecycle-run/act-identity.ts`), a per-row act is the same act only
// on the same row. So a call carrying a row meets a row-less act only through a handle,
// which names one control, and a call with no row meets any act of the same target.
// On one row, two acts are the same unless their controls' words differ: pressing
// a row's control by hand and in a loop ran under different selectors, and that must not
// read as two acts, while a row's two different controls must.
//
// **One row, several shapes (`./same-row.ts`).** A row reaches this record as a by-hand read holds
// it, as a pass carries it, as a Flow's For Each hands it on after a record output reshaped it, and
// as the press itself left it. A digest of its fields holds only while it reads the same. So a row a
// call carries answers to its own digest and to those of the rows held that are the same row, an act
// keeps them all while its id and its `rowIdentity` stay the row's own, and every check about a row
// reads them all. A row that fits several is done if any of them is an acted one: it may be that
// row, and a row wrongly held not done is an act done twice. A by-hand press by a handle a read
// printed is on the row as that read held it, so it is read the same way: a run's For Each may have
// pressed that row in the shape its record output left it.
//
// **Begun before it is sent (`begun`).** A lasting call goes on the record as
// `may_have_landed`, and that write is awaited, before anything is dispatched, so a process
// that dies mid-press leaves the act held (`unknown`) and never reports it landed. What the
// answer then says replaces that: `settled` first puts the record back as it stood and then
// reads the answer as if the call had only just been made, so an act's id, rows and count
// come out exactly as they would without it. A write that fails sends nothing.
//
// **A look lifts a hold only after a refusal (t870).** A round looks at the page before its
// model decides anything, and a carried-on attempt starts with such a look too, so counting those
// let a careless press through on a page that said it had landed. So the first press after an act
// became may-have-landed is always refused, whatever looks came before, and that refusal tells the
// model; only a look after it opens the act (`admit`, `looked`). This costs a press and a look
// more, only for an act in doubt. After that, whether to press is the model's reading of the page:
// Core does not read what a look shows. A forward run leaves a held row out whatever was looked at.
//
// **A lasting act whose effect is not known is never made again (`unknown`).** It was sent, and nothing says what it
// did: the client ended, its answer was lost, or nothing showed whether it took effect (it settled `uncertain`). Core
// does not read what a look shows, so a model that reads and then presses again on a guess would pay or send twice:
// it is refused every time, with words that say why, also in a later attempt of the same task and for a press begun
// and never settled. A person's Run again is what makes it once more (`./seed.ts`). An act the engine `doubted` after
// it answered success is not held so: a look may open it as above.
//
// Who was refused is kept in memory, on purpose. A restart between the refusal and the look loses
// it, so the next model is refused once more, never let through: it has seen no refusal itself, and
// its carried-on round's opening look must not open the act for it.
//
// **A press on a row of a list, and nothing says which (t869).** The page says a press was on an item, and its words
// fit no row, or a row a pass carried says only its control's own name. So no row is held done for it. The list it
// was pressed on is kept, and the next read of the same shape says: the rows that read differently are the ones held,
// and rows that read the same were not pressed. A read that changes none, or that shares no row with the list, says nothing,
// and the next is asked. A press that leaves no mark on any read is a limit: no row is held, so it may be pressed again.
//
// That limit is counted, so it is measured before anything is done about it (`actsWithNoRow`, t869): each such act is marked once, when a read of its
// list shows none of its rows changed, with one plain line in the step log (no page text) and a count the attempt carries.
//
// **Before it is sent (`foreseen`, t870).** A by-hand press by a handle says nothing the record can
// know it by, so the domain says what it would be, and this is read beside the call's own identity.
// It only adds to what is refused, in the order an answer's own ties are read:
//
//   words that fit a row   the same act on that row, by its values in any shape, unless the
//                          controls' words differ: what `actedOn` ties after an answer.
//   the row's own page     the same, only where its key or control's words also agree.
//   on no row              the frozen form's keys: an act on no row by its address or whole
//                          fingerprint, an act on a row by its address alone. A row's control
//                          has the same fingerprint on every row, so that says nothing here.
//
// Neither form counts across pages: the same control on another page is another act ("Save" on
// two items), when both pages are known. Where one is not, it is held the same, as above. An act
// that was begun and never answered is known by the frozen form too, and by the words' row.
//
// **Rows nobody can tell apart (t870).** A press whose row fits several is refused while it may be
// the one done, since doing it twice is what nobody can take back, and it says so (`rowsUnclear`):
// the plain "already done" would be untrue of a row that may never have been pressed. One thing lets
// it go, the act's own answer: where the sentence naming what it acted on (`actedOnWords`) fits one
// row, now that a read has told them apart, and the press is on another row known to be another.
// Nothing else says which. How many landings against how many rows fit says how many are left, not
// which, so it would press one of them twice as easily as not. A frozen address could differ only
// because the press changed the control. So a row a run acted on in a shape that fits two, whose
// answer named no item, stays held on both, and the loop ladder asks the person. A press by a call
// that has the act's own key stays refused whatever the words say: one control is one control.
//
// **The row a target's own node is in (WE-3).** A read whose rows hold their own nodes says which row a call whose target
// is one of them is on (`./targets/known-targets.ts`), as it does for an act. That names the call's row ahead of its
// foreseen words, which fit every row that reads alike: one record entered on two lines was held as one act. It only
// names the row; the call still answers to its keys, so a count asked keeps its room and an untied node leaves it to words.
//
// **Rows left out (`rowsHeldDone`).** How many rows this attempt left out because an EARLIER attempt did them and they were held done (a row this attempt pressed itself is not left out)
// (`./rows-left-out.ts`). In memory, as it says what this attempt did.
//
// **A count across a real run (`carried`, `counted`).** A run that settles into this record
// compares each pass with what it did itself, so a person's "add 3" must still press three
// times: it may pass while the count has room. A run that only carries acts from an attempt
// before it reads no count, as it never did: what was done is not done again. Room is given only
// to a carried act from an attempt that did not end achieved (`doneInAchieved`, `./done-in-achieved.ts`):
// one that did is done whatever its count, since one press can land several.
//
// **A held press on a replay (t994, F23 `run-mwov0vf8-41ab862a`).** A press held only to a look (`heldOnRepeat`) is
// refused until a look, and a model gives it one. A later attempt's run of its saved Flow has no model, so `carried`
// refused it on every replay: a stepper's Next whose answer said its heading now read otherwise was never pressed
// again, its next step's control never arose, and that step ended gone, attempt after attempt. The run gives it its
// look mechanically instead (`SVC/answer-first/run-acts/run-gate.ts`): `carriedHold` says a call's match stands only by
// such holds, and where the host says nothing the step brought about is on the page, its `letGo` lets the hold go
// for this attempt and the press runs. An act declared or claimed, landed or may have, is never let go so.
//
// **An act named by the step it became (`calls`, `./call-acts.ts`, t1075, `run-mwynbry2-f3c88dc7`).** Identity across stages is
// the best reading of parameters, and a saved step may carry parameters its press never had: the assembly wrote
// `requiresChosen` onto the saved "+ Add", its keys stopped matching the press attempt 1 had landed, and attempt 2's
// replay pressed it again. Core's own run parameters are now left out of identity (`./identity/target-keys.ts`), and
// beside that the act is named by its step: each call of the attempt is remembered with the act it made (in memory,
// by the loop's call id), and when the attempt saves its Flow the act is named `step:<plan key>` for the step its call
// became (`SVC/answer-first/run-acts/step-stamps.ts`), as a trial's act is. A call id two acts answered to (a fresh round
// that reused it) names neither. A real run then refuses that step by its name (`carried`), whatever its parameters
// say, where the step's action is one the act answers to and, where both name a control in words, the same control:
// a plan key is a position in its Flow, so a later revision whose step there presses something else is not held by it.

import { type AutomationStudioAttemptAct, type AutomationStudioAttemptActClass, readAttemptActClasses } from "@fluxiq/contracts/automation";
import type { JsonObject } from "../../../core/index.ts";
import type {
  AutomationStudioAttemptActAdmission,
  AutomationStudioAttemptActBegun,
  AutomationStudioAttemptActCall,
  AutomationStudioAttemptActEntry,
  AutomationStudioAttemptActOutcome,
  AutomationStudioAttemptActPlaceNote,
  AutomationStudioAttemptActRecordData
} from "./contracts.ts";
import { automationStudioAttemptActRowSaysOnlyControl, automationStudioAttemptActId, automationStudioAttemptActRowIdentity } from "./identity/index.ts";
import { automationStudioLlmStepLogNote } from "../../llm/step-log/index.ts";
import { parseAutomationStudioAttemptActRecordData } from "./record-data.ts";
import { AutomationStudioAttemptActRecordWrites as RecordWrites } from "./writes.ts";
import { AutomationStudioAttemptActRowTies as RowTies } from "./row-ties.ts";
import { AutomationStudioAttemptActRowsLeftOut as RowsLeftOut } from "./rows-left-out.ts";
import { AutomationStudioAttemptActItems as ActItems } from "./item-names.ts";
import { automationStudioAttemptActCarriedWords } from "./carried-words.ts";
import { automationStudioAttemptActControlName } from "./control-name.ts";
import { automationStudioAttemptActScreenedWords } from "./words.ts";
import { AutomationStudioAttemptActCalls } from "./call-acts.ts";
import { AutomationStudioAttemptActKnownTargets, type AutomationStudioAttemptActTargets } from "./targets/index.ts";

/** What a fresh round is told about the record, in words that teach nothing about any site. */
const MODEL_RULE = "These acts already happened in this task or may have. Never repeat one: count what landed as done and carry on with what is left. Check the page for one that may have landed: if its effect is there, it is done. A first try at it again is refused and says to check, and only a call that reads the page after that lets it go.";

/** `rows` are every row this call answers to, in every shape; `named` are those it says it is on itself (its row's own digest, the rows that printed its handle, or the row whose own node its target is), which an act made by this call is named by. */
type TargetKeys = ReturnType<AutomationStudioAttemptActKnownTargets["keysOf"]>;
type Identity = TargetKeys & { actionId: string; rows: string[]; named: string[] };
type ForRun = { actionId: string; parameters: JsonObject; row?: JsonObject | undefined; steps?: readonly string[] | undefined; counted?: boolean };
/** A lasting call on the record and not yet answered: its entry, and what that entry was before, where it was there. */
type Begun = { entry: AutomationStudioAttemptActEntry; before?: AutomationStudioAttemptActEntry };
/** What a call's `foreseen` says, read: the frozen form's keys, the rows its words fit (`named`, as found, and `namedSame`, in every shape acted on), and those of the page in hand. */
type Foreseen = { actionId: string; frozen: TargetKeys | undefined; named: string[]; namedSame: ReadonlySet<string>; onPage: ReadonlySet<string> };

export class AutomationStudioAttemptActRecord {
  private readonly entries: AutomationStudioAttemptActEntry[];
  private readonly ties: RowTies;
  private place: AutomationStudioAttemptActRecordData["place"];
  private readonly writes: RecordWrites;
  private readonly now: () => number;
  private readonly asked: ((call: AutomationStudioAttemptActCall) => number | undefined) | undefined;
  /** Keyed by the call itself: only the answer to that call may replace what it began. */
  private readonly open = new Map<AutomationStudioAttemptActCall, Begun>();
  /** The act a run's step last settled as landed, by the step's name, for `doubted`. In memory only: it is about the run under way. */
  private readonly landedBySteps = new Map<string, AutomationStudioAttemptActEntry>();
  /** Acts a call was refused for since they became may-have-landed, the only ones a look opens. In memory only (header). */
  private readonly refusedFor = new Set<AutomationStudioAttemptActEntry>();
  /** The few words of the listing an act was on (`./item-names.ts`), said on the act a person reads and kept out of what is persisted: the record holds no page text. In memory only. */
  private readonly items = new ActItems();
  /** The control's own word of an act whose words nothing gave (`./control-name.ts`), said on the act a person reads. In memory only. */
  private readonly controls = new WeakMap<AutomationStudioAttemptActEntry, string>();
  /** Rows left out as held done, for `rowsHeldDone`, and which rows a read returned twice, for the words of a refusal. In memory only (header). */
  private readonly leftOut = new RowsLeftOut();
  /** Which act each call of this attempt made, and naming those acts by the steps their calls became (header, "An act named by the step it became"). In memory only. */
  readonly calls = new AutomationStudioAttemptActCalls({ entries: () => this.entries, changed: () => void this.changed(), keysOf: (actionId, parameters) => this.targets.keysOf(actionId, parameters) });
  /** Which nodes of an environment the acts are on (`./targets/known-targets.ts`). */
  readonly targets: AutomationStudioAttemptActKnownTargets;

  constructor(options: { seed?: AutomationStudioAttemptActRecordData; persist?: (data: AutomationStudioAttemptActRecordData) => Promise<void>; now?: () => number; asked?: (call: AutomationStudioAttemptActCall) => number | undefined; targets?: AutomationStudioAttemptActTargets } = {}) {
    const seed = options.seed === undefined ? undefined : parseAutomationStudioAttemptActRecordData(options.seed);
    if (seed && !seed.ok) throw new TypeError(`An act record's seed was not readable: ${seed.issues.join(", ")}.`);
    this.entries = seed?.ok ? seed.data.acts : [];
    this.ties = new RowTies(seed?.ok ? seed.data : undefined);
    this.place = seed?.ok ? seed.data.place : undefined;
    this.writes = new RecordWrites(options.persist, () => this.data(), () => this.entries.length === 0);
    this.now = options.now ?? Date.now;
    this.asked = options.asked;
    this.targets = new AutomationStudioAttemptActKnownTargets(options.targets, () => this.entries);
  }

  /** Whether this call may be dispatched (header). `look_first` is the refusal itself: the caller says it and sends nothing, and only then does a look open the act. */
  admit(call: AutomationStudioAttemptActCall): AutomationStudioAttemptActAdmission {
    const identity = this.identityOf(call.actionId, call.parameters, call.row);
    const matching = this.sameActs(call, identity).filter(refusable);
    const landed = matching.find((entry) => entry.state === "landed" && !hasRoom(entry, identity));
    if (landed) {
      this.leftOut.refused(this.heldRows(call, identity, landed));
      return { kind: "already_done", act: this.shown(landed), ...(this.rowsUnclear(call, identity, landed) ? { rowsUnclear: true as const } : {}) };
    }
    const unanswered = matching.find((entry) => entry.state === "may_have_landed" && entry.unknown === true);
    if (unanswered) {
      this.leftOut.refused(this.heldRows(call, identity, unanswered));
      return { kind: "look_first", act: this.shown(unanswered), unknown: true };
    }
    const close = this.targets.others.of(call, { classes: declaredClasses(call), forms: [...(identity.forms ?? []), ...(this.foreseenOf(call)?.frozen?.forms ?? [])], rows: this.pressedRows(call, identity), path: this.place?.path }).filter((entry) => refusable(entry) && !matching.includes(entry));
    const blind = [...matching, ...close].filter((entry) => entry.state === "may_have_landed" && !entry.lookedSince);
    for (const entry of blind) this.refusedFor.add(entry);
    if (blind[0]) this.leftOut.refused(this.heldRows(call, identity, blind[0]));
    const held = blind[0] ?? this.targets.others.holds(close.filter((entry) => !hasRoom(entry, identity)));
    return held ? { kind: "look_first", act: this.shown(held) } : { kind: "run" };
  }

  /** How many distinct rows this attempt left out because the record held them done by an earlier attempt: a row this attempt pressed itself, by any route, is not left out (header). */
  rowsHeldDone(): number {
    // A row this attempt pressed itself was done by hand, by whatever route it was passed over after: it is not one the person would miss.
    const own = this.entries.filter((entry) => !entry.carried && !entry.undeclared && entry.state === "landed" && this.leftOut.holds(entry.rows)).length;
    return Math.max(0, this.leftOut.count(this.ties) - own);
  }

  /** How many acts a read of their list left with no row held (header): each is counted once, however many reads followed. It is what the attempt carries as `actsWithNoRow`. */
  actsWithNoRow(): number {
    return this.entries.filter((entry) => entry.unmarked === true && entry.rows.length === 0 && !entry.undeclared).length;
  }

  /** Whether this call declares a lasting act, so that it must be begun before it is sent. */
  lasting(call: AutomationStudioAttemptActCall): boolean {
    return declaresLasting(call);
  }

  /**
   * A lasting call about to be sent: on the persisted record as may have landed once this resolves (header). The
   * caller sends it only on `on_record`, and then answers with `settled`, or `withdrawn` where it turned out no act.
   */
  async begun(call: AutomationStudioAttemptActCall, words: { what?: string | undefined; where?: string | undefined } = {}): Promise<AutomationStudioAttemptActBegun> {
    if (!declaresLasting(call)) return "not_lasting";
    const called = this.identityOf(call.actionId, call.parameters, call.row);
    if (call.row !== undefined) this.noteActedRow(call.row);
    const frozen = this.foreseenForm(call);
    const known = this.sameActs(call, called)[0];
    if (known) {
      this.open.set(call, { entry: known, before: structuredClone(known) });
      this.absorb(known, frozen, called, declaredClasses(call), "may_have_landed");
      // Unanswered until its answer settles it: a process that dies here leaves it held (header, `unknown`).
      known.unknown = true;
      this.calls.note(call.callId, known);
    } else {
      const entry = this.newEntry(call, { effectApplied: false, uncertain: true, words: { what: words.what ?? "", where: words.where ?? "" } }, called, frozen, "may_have_landed", true);
      entry.unknown = true;
      this.readCount(entry, call, called);
      this.entries.push(entry);
      this.open.set(call, { entry });
      this.calls.note(call.callId, entry);
    }
    if (await this.changed()) return "on_record";
    // Not on the record, so not sent: nothing happened, and the failed write is kept for `flushed`.
    this.withdrawn(call);
    return "not_written";
  }

  /** A begun call that proved to be no act (a read, whatever it declared): the record as it stood before it began. */
  withdrawn(call: AutomationStudioAttemptActCall): void {
    if (this.rolledBack(call)) void this.changed();
  }

  /** A call that ran. Records it when it is a lasting act. `uncertain` means it ran and its effect is not known. */
  settled(call: AutomationStudioAttemptActCall, outcome: AutomationStudioAttemptActOutcome): AutomationStudioAttemptAct | undefined {
    const begun = this.rolledBack(call);
    const lasting = declaresLasting(call);
    const uncertain = outcome.uncertain === true;
    const called = this.identityOf(call.actionId, call.parameters, call.row);
    if (!outcome.effectApplied && !uncertain) {
      if (lasting) this.touchUnsettled(called);
      if (begun) void this.changed();
      return undefined;
    }
    if (call.row !== undefined) this.noteActedRow(call.row);
    const ran = outcome.ranWith?.parameters ? this.identityOf(outcome.ranWith.actionId ?? call.actionId, outcome.ranWith.parameters, call.row) : undefined;
    // It answers to the place and fingerprint it was foreseen in too: what the press ran with may hold more than the look it came from did, and the next press may come from such a look.
    const foreseenForm = this.foreseenForm(call);
    const frozen = ran ? { ...ran, keys: [...ran.keys, ...(foreseenForm?.placeKeys ?? [])], forms: [...(ran.forms ?? []), ...(foreseenForm?.forms ?? [])] } : foreseenForm;
    const state = lasting && !uncertain ? "landed" : "may_have_landed";
    const known = this.sameActs(call, called).find((entry) => lasting || entry.undeclared);
    if (known) {
      const wasUndeclared = known.undeclared === true;
      this.absorb(known, frozen, called, lasting ? declaredClasses(call) : undefined, state);
      if (lasting && uncertain) known.unknown = true;
      else if (lasting) delete known.unknown;
      if (known.undeclared && outcome.changedState === true) known.changedState = true;
      if (wasUndeclared && lasting) this.readCount(known, call, called);
      this.items.noteAct(known, { actedOn: outcome.actedOn, row: call.row, card: outcome.card });
      this.noteControl(known, call, outcome);
      this.landedAt(outcome.step, known);
      this.calls.note(call.callId, known);
      this.targets.noteMade(known, call);
      this.leftOut.ranOn(known.rows, this.ties);
      void this.changed();
      return this.shown(known);
    }
    const entry = this.newEntry(call, outcome, called, frozen, state, lasting);
    if (lasting && uncertain) entry.unknown = true;
    this.items.noteAct(entry, { actedOn: outcome.actedOn, row: call.row, card: outcome.card });
    this.noteControl(entry, call, outcome);
    if (lasting) this.readCount(entry, call, called);
    this.entries.push(entry);
    this.calls.note(call.callId, entry);
    this.targets.noteMade(entry, call);
    this.landedAt(outcome.step, entry);
    this.leftOut.ranOn(entry.rows, this.ties);
    void this.changed();
    return this.shown(entry);
  }

  /**
   * The engine judged a step after its act answered success: a `done when:` that stayed false, an effect that never
   * showed. The press may not have happened, and the record said it had, so it now says may have: never repeated
   * blind, and open to a retry after a look, which a landed act would never be.
   */
  doubted(step: string): void {
    const entry = this.landedBySteps.get(step);
    if (!entry || entry.state !== "landed") return;
    this.landedBySteps.delete(step);
    if (entry.asked !== undefined) entry.landings = Math.max(0, (entry.landings ?? 0) - 1);
    entry.state = "may_have_landed";
    entry.lookedSince = false;
    this.refusedFor.delete(entry);
    entry.at = this.now();
    void this.changed();
  }

  /** An observation ran: an act a call was refused for may now be retried, not blind (header). One nothing refuses, since it declared nothing, is only shown as looked at. */
  looked(): void {
    this.targets.others.looked();
    let changed = false;
    for (const entry of this.entries) {
      if (entry.state !== "may_have_landed" || entry.lookedSince) continue;
      if (refusable(entry) && !this.refusedFor.has(entry)) continue;
      entry.lookedSince = true;
      changed = true;
    }
    if (changed) void this.changed();
  }

  /** Whether this row already took a lasting act (never by position or handle), in any shape it reached the record in (header). */
  rowDone(given: JsonObject): boolean {
    const row = this.targets.row(given);
    const identity = automationStudioAttemptActRowIdentity(row);
    if (identity === undefined || !this.entries.some((entry) => stands(entry) && entry.rows.length > 0)) return false;
    const same = new Set(this.ties.sameAs(row));
    const done = this.entries.some((entry) => stands(entry) && entry.rows.some((held) => same.has(held)) && !this.namesAnotherRow(entry, [identity]));
    if (done) this.leftOut.passedOver(identity);
    return done;
  }

  /** Whether a step's non-row lasting act already landed. A may-have-landed one counts: a step so held is checked, never sent again. */
  stepDone(call: Pick<AutomationStudioAttemptActCall, "actionId" | "parameters" | "row">): boolean {
    const identity = this.identityOf(call.actionId, call.parameters, call.row);
    const found = this.entries.find((entry) => matches(entry, identity) && stands(entry) && !(entry.state === "landed" && hasRoom(entry, identity)));
    if (found) this.leftOut.refused(found.rows);
    return found !== undefined;
  }

  /** The act a real run must not do again (`SVC/answer-first/run-acts/`), read by the Flow node's own action, parameters, row and step names. `counted`: one whose count has room may run (header). */
  carried(call: ForRun): AutomationStudioAttemptAct | undefined {
    const identity = this.identityOf(call.actionId, call.parameters, call.row);
    const found = carriedMatches(this.entries, call, identity)[0];
    if (found) for (const row of identity.rows.slice(0, 1)) this.leftOut.passedOver(row);
    if (found && identity.rows.length === 0) this.leftOut.refused(found.rows);
    return found ? this.shown(found) : undefined;
  }

  /**
   * What `carried` would refuse this call for, read without refusing it: the act, and whether every act it matches is
   * held only to a look (`toALook`: a press that declared nothing, held because its answer said it changed something
   * that stays, header "A held press on a replay"). Nothing is counted as left out by this read.
   *
   * `letGo`: a look at the page showed none of what this call's step brought about on it (the host's `not_seen`), so
   * the acts held only to a look that it matches do not stand here. Their hold goes for this attempt, and the press
   * goes on as this attempt's own plain press, settled by its answer as any is. A later attempt holds it again.
   */
  carriedHold(call: ForRun): { act: AutomationStudioAttemptAct; toALook: boolean; letGo(): void } | undefined {
    const found = carriedMatches(this.entries, call, this.identityOf(call.actionId, call.parameters, call.row));
    if (!found[0]) return undefined;
    const letGo = () => {
      const held = found.filter(heldToALook);
      for (const entry of held) delete entry.heldOnRepeat;
      if (held.length > 0) void this.changed();
    };
    return { act: this.shown(found[0]), toALook: found.every(heldToALook), letGo };
  }

  /** Remembers the rows of one read, so a by-hand press by a handle one printed counts for that row, and two rows alike in this one list are known from one row said in two lists. */
  noteReadRows(given: readonly JsonObject[]): void {
    if (given.length === 0) return;
    const rows = given.map((row) => this.targets.row(row));
    this.targets.noteRows(given);
    for (const row of rows) this.items.noteRow(row);
    const read = this.ties.note(rows);
    this.leftOut.noteList(read);
    // An act made before the read that lists its row, however that read writes it (header of `./row-ties.ts`).
    for (const entry of this.entries) {
      if (entry.rows.length === 0) this.tieLate(entry);
      if (entry.rows.length === 0 && entry.listBefore) this.tieByChange(entry, read);
      else if (entry.actedOnWords) entry.rows = [...new Set([...entry.rows, ...this.ties.ofWords(entry.actedOnWords, read)])];
    }
    void this.changed();
  }

  /** Where a call left the page: what a later by-hand act there belongs to (`./row-ties.ts`). */
  notePlace(note: AutomationStudioAttemptActPlaceNote): void {
    const before = JSON.stringify(this.place ?? null);
    const named = note.actedOn === undefined ? [] : this.ties.ofWords(RowTies.wordsOf(note.actedOn));
    const pathOf = (address: string | undefined) => address === undefined ? undefined : RowTies.pathOf(address);
    const path = pathOf(note.location) ?? pathOf(note.url);
    const reached = path === undefined ? [] : this.ties.ofPath(path);
    const rows = named.length > 0 ? named : reached;
    if (rows.length > 0) this.place = { rows, ...(path !== undefined ? { path } : {}) };
    else if (path !== undefined && this.place?.path !== path) this.place = { rows: [], path };
    if (JSON.stringify(this.place ?? null) !== before) void this.changed();
  }

  /** An act as a person reads it: the contract's shape, with the listing it was on where its answer said which. */
  private shown(entry: AutomationStudioAttemptActEntry): AutomationStudioAttemptAct {
    const act = contractAct(entry);
    const item = this.items.of(entry);
    // Where nothing gave the words, the control's own word stands before the class's line. In memory only, as the item is: a persisted line holds no page text.
    const control = automationStudioAttemptActScreenedWords({}, entry.classes).what === act.what ? this.controls.get(entry) : undefined;
    const named = item === undefined && control === undefined ? act : { ...act, what: automationStudioAttemptActScreenedWords(control === undefined ? { what: act.what } : {}, entry.classes, item, control).what };
    return entry.carried ? { ...named, what: automationStudioAttemptActCarriedWords(named.what, entry.state) } : named;
  }

  /** The contract's shape, what a result carries: never an undeclared press. */
  acts(): AutomationStudioAttemptAct[] {
    return this.entries.filter((entry) => !entry.undeclared).map((entry) => this.shown(entry));
  }

  /** What a fresh round is told, screened words only. */
  forModel(): JsonObject {
    return {
      rule: MODEL_RULE,
      acts: this.entries.map((entry) => ({
        id: entry.id, what: whatOf(entry), where: entry.where, classes: [...entry.classes], state: entry.state,
        ...(entry.rows.length > 0 ? { onARow: true } : {}),
        ...(entry.undeclared ? { undeclared: true } : {}),
        ...(entry.carried ? { carried: true } : {}),
        ...(entry.state === "may_have_landed" ? { lookedSince: entry.lookedSince } : {})
      }))
    };
  }

  data(): AutomationStudioAttemptActRecordData {
    // The rows are handed out themselves: a row held is replaced, never changed in place (`./held-rows.ts`).
    return { kind: "attempt_act_record", schemaVersion: 1, acts: structuredClone(this.entries), ...this.ties.data(), ...(this.place ? { place: structuredClone(this.place) } : {}) };
  }

  /** Waits for every write asked so far; throws an unsuperseded failure. A later committed whole snapshot repairs it. */
  async flushed(): Promise<void> {
    await this.writes.flushed();
  }

  private identityOf(actionId: string, parameters: JsonObject, given: JsonObject | undefined): Identity {
    const target = this.targets.keysOf(actionId, parameters);
    const row = this.targets.row(given);
    // A row that says only what its control says tells no row from another, and an act on it names none (`./same-row.ts`, header, 3).
    const ownRow = row === undefined || automationStudioAttemptActRowSaysOnlyControl(row, target.controls) ? undefined : automationStudioAttemptActRowIdentity(row);
    if (ownRow !== undefined) return { ...target, actionId, named: [ownRow], rows: this.ties.sameAs(row!) };
    const printed = target.handle !== undefined ? this.ties.ofHandle(target.handle) : [];
    // The row whose own node the target is names the row; the call still answers to its keys (header, "The row a target's own node is in").
    const named = printed.length > 0 ? printed : this.targets.rowsOf(target.forms);
    return { ...target, actionId, named, rows: [...new Set([...printed, ...this.ties.sameAsPrinted(printed, this.actedRows())])] };
  }

  /** Every row an act is on, the only rows another shape of a row can be done by. */
  private actedRows(): Set<string> {
    return new Set(this.entries.flatMap((entry) => entry.rows));
  }

  /** Holds the row an act is on, so the same row in another shape is known. It is no read: a read's list is what `./same-row.ts` reads a difference by. */
  private noteActedRow(given: JsonObject): void {
    const row = this.targets.row(given);
    this.items.noteRow(row);
    this.ties.noteActed(row);
  }

  /** The record as it stood before this call began: the entry gone, or as it was. Says whether there was anything to put back. */
  private rolledBack(call: AutomationStudioAttemptActCall): boolean {
    const begun = this.open.get(call);
    if (!begun) return false;
    this.open.delete(call);
    const { entry, before } = begun;
    if (before) {
      for (const key of Object.keys(entry)) delete (entry as Record<string, unknown>)[key];
      Object.assign(entry, before);
    } else {
      this.entries.splice(this.entries.indexOf(entry), 1);
      // The entry its begin made is gone, so the call names no act until its answer says which.
      this.calls.forget(call.callId, entry);
    }
    return true;
  }

  /** Remembers the landing a run's step just made, for `doubted`. */
  private landedAt(step: string | undefined, entry: AutomationStudioAttemptActEntry): void {
    if (step !== undefined && entry.state === "landed") this.landedBySteps.set(step, entry);
  }

  /** Every act this call is the same act as, by its own identity and by what the domain says it would be (header). */
  private sameActs(call: AutomationStudioAttemptActCall, identity: Identity): AutomationStudioAttemptActEntry[] {
    const foreseen = this.foreseenOf(call);
    const own = this.entries.filter((entry) => matches(entry, identity));
    const found = foreseen ? [...new Set([...own, ...this.entries.filter((entry) => matchesForeseen(entry, foreseen, this.place?.path))])] : own;
    const pressed = this.pressedRows(call, identity);
    const itsKeys = identity.rows.length > 0 || call.row !== undefined ? [] : [...identity.keys, ...(foreseen?.frozen?.keys ?? []), ...(foreseen?.frozen?.placeKeys ?? [])];
    // Two nodes of an environment may share a key its weights alone tell apart, so such a key is no press of the act's own control.
    const isItsOwn = (entry: AutomationStudioAttemptActEntry) => itsKeys.some((key) => entry.keys.includes(key) && !entry.targets?.some((form) => form.key === key));
    return found.filter((entry) => !this.targets.standsApart(call, entry) && (isItsOwn(entry) || !this.namesAnotherRow(entry, pressed)));
  }

  /** The rows a call is on, as far as it says: its own, a handle's a read printed, or those its foreseen words fit. */
  private pressedRows(call: AutomationStudioAttemptActCall, identity: Identity): string[] {
    return identity.named.length > 0 ? identity.named : this.foreseenOf(call)?.named ?? [];
  }

  /** Whether the act's own answer says it was on one row, and this press is on another known to be another (header). */
  private namesAnotherRow(entry: AutomationStudioAttemptActEntry, pressed: readonly string[]): boolean {
    const [row] = pressed;
    if (row === undefined || pressed.length > 1 || entry.rows.includes(row) || !entry.actedOnWords) return false;
    const said = this.ties.ofWords(entry.actedOnWords);
    return said.length === 1 && said[0] !== row && this.ties.toldApart(said[0]!, row);
  }

  /** Whether several rows fit this call and it may not be the one done, as far as anything says (header). */
  private rowsUnclear(call: AutomationStudioAttemptActCall, identity: Identity, entry: AutomationStudioAttemptActEntry): boolean {
    const pressed = this.pressedRows(call, identity);
    if (pressed.length === 0) return false;
    if (pressed.length > 1 || this.leftOut.isSeveral(pressed[0]!)) return true;
    const said = entry.actedOnWords ? this.ties.ofWords(entry.actedOnWords) : [];
    if (said.length === 1 && said[0] === pressed[0]) return false;
    return this.ties.distinct(new Set(entry.rows.flatMap((row) => this.ties.fitsOf(row)))) > 1;
  }

  /** The rows a refused call left out: those it says it is on, else those the act it is refused for is on. */
  private heldRows(call: AutomationStudioAttemptActCall, identity: Identity, entry: AutomationStudioAttemptActEntry): readonly string[] {
    const pressed = this.pressedRows(call, identity);
    return pressed.length > 0 ? pressed : entry.rows;
  }

  /** A call's `foreseen`, read; none for a call that carries its row. Its words name rows only where no row's own node is its target (header). */
  private foreseenOf(call: AutomationStudioAttemptActCall): Foreseen | undefined {
    if (!call.foreseen || call.row !== undefined) return undefined;
    const { words, parameters } = call.foreseen;
    const frozen = parameters ? this.targets.keysOf(call.actionId, parameters) : undefined;
    const byNode = this.targets.rowsOfCall(call.actionId, call.parameters, frozen?.forms);
    // Asked whatever names the row: the item is read once, before the call is sent (`./targets/known-targets.ts`).
    const item = this.targets.itemOf(call);
    const sentence = [words, frozen?.says, item].filter(Boolean).join(" ");
    const named = byNode.length > 0 ? byNode : sentence ? this.ties.ofControlWords(RowTies.wordsOf(sentence)) : [];
    const acted = this.actedRows();
    const inShapes = (rows: readonly string[]) => new Set([...rows, ...this.ties.sameAsHeld(rows, acted)]);
    return { actionId: call.actionId, frozen, named, namedSame: inShapes(named), onPage: named.length > 0 ? new Set<string>() : inShapes(this.place?.rows ?? []) };
  }

  /** The frozen form a call is foreseen to run with, as an act will answer to it. */
  private foreseenForm(call: AutomationStudioAttemptActCall): Identity | undefined {
    return call.foreseen?.parameters ? this.identityOf(call.actionId, call.foreseen.parameters, call.row) : undefined;
  }

  /** The control an act pressed, in its own word, kept for as long as it was not said before. */
  private noteControl(entry: AutomationStudioAttemptActEntry, call: AutomationStudioAttemptActCall, outcome: AutomationStudioAttemptActOutcome): void {
    if (this.controls.has(entry)) return;
    const name = automationStudioAttemptActControlName(outcome.ranWith?.parameters) ?? automationStudioAttemptActControlName(call.foreseen?.parameters) ?? automationStudioAttemptActControlName(call.parameters);
    if (name !== undefined) this.controls.set(entry, name);
  }

  /** A declared call that answered it did nothing: what it may have done stands, and only a new look lets it try again. */
  private touchUnsettled(identity: Identity): void {
    const open = this.entries.filter((entry) => matches(entry, identity) && entry.state === "may_have_landed" && entry.lookedSince);
    for (const entry of open) entry.lookedSince = false;
    if (open.length > 0) void this.changed();
  }

  /** A known act seen again: it answers to these forms too, and a retry that landed settles it. */
  private absorb(entry: AutomationStudioAttemptActEntry, frozen: Identity | undefined, called: Identity, classes: AutomationStudioAttemptActClass[] | undefined, state: AutomationStudioAttemptAct["state"]): void {
    entry.keys = [...new Set([...entry.keys, ...called.keys, ...(frozen?.keys ?? [])])];
    entry.actions = [...new Set([...entry.actions, called.actionId, ...(frozen ? [frozen.actionId] : [])])];
    entry.handleKeys = [...new Set([...entry.handleKeys, ...called.handleKeys])];
    const controls = [...new Set([...(entry.controls ?? []), ...(frozen?.controls ?? []), ...(called.controls ?? [])])];
    if (controls.length > 0) entry.controls = controls;
    this.targets.hold(entry, [...(frozen?.forms ?? []), ...(called.forms ?? [])]);
    if (frozen?.fingerprinted || called.fingerprinted) entry.fingerprinted = true;
    if (entry.state !== "landed" || entry.asked !== undefined) {
      if (entry.asked !== undefined && state === "landed") entry.landings = (entry.landings ?? 0) + 1;
      entry.state = state;
      entry.lookedSince = false;
      // This attempt did it itself now, so it is no longer only an earlier attempt's.
      delete entry.carried;
      delete entry.doneInAchieved;
      this.refusedFor.delete(entry);
      // A new landing is a new thing for a run to carry (`SVC/answer-first/run-acts/store.ts`).
      entry.at = this.now();
    }
    if (!classes) return;
    delete entry.undeclared;
    delete entry.heldOnRepeat;
    if (classes.length > 0 && entry.classes.length === 0) entry.classes = classes;
  }

  private newEntry(call: AutomationStudioAttemptActCall, outcome: AutomationStudioAttemptActOutcome, called: Identity, frozen: Identity | undefined, state: AutomationStudioAttemptAct["state"], lasting: boolean): AutomationStudioAttemptActEntry {
    const classes = declaredClasses(call);
    const actedOnWords = outcome.actedOn === undefined ? undefined : RowTies.wordsOf(outcome.actedOn);
    const said = actedOnWords ? this.ties.ofWords(actedOnWords) : [];
    const named = said.length > 0 ? said : this.foreseenOf(call)?.named ?? [];
    const forms = [...(frozen?.forms ?? []), ...(called.forms ?? [])];
    const byNode = this.targets.rowsOf(forms);
    const rows = called.rows.length > 0 ? called.rows : byNode.length > 0 ? byNode : named.length > 0 ? named : this.place?.rows ?? [];
    const only = called.named.length === 1 ? called.named[0] : rows.length === 1 ? rows[0] : undefined;
    // The frozen form names the act from here on; a handle stops meaning anything when the build ends.
    const key = (frozen?.keys ?? called.keys)[0] ?? called.keys[0]!;
    const words = automationStudioAttemptActScreenedWords(outcome.words, classes);
    const controls = frozen?.controls ?? called.controls;
    const id = automationStudioAttemptActId({ key, row: only });
    const entry: AutomationStudioAttemptActEntry = {
      id: forms.length > 0 ? this.targets.idOfItsOwn(id) : id,
      what: words.what, where: words.where, classes, state,
      ...(only !== undefined ? { rowIdentity: only } : {}),
      ...(lasting ? {} : { undeclared: true as const }),
      ...(!lasting && outcome.changedState === true ? { changedState: true as const } : {}),
      stage: call.stage,
      actions: [...new Set([call.actionId, ...(frozen ? [frozen.actionId] : [])])],
      keys: [...new Set([...called.keys, ...(frozen?.keys ?? [])])],
      handleKeys: called.handleKeys,
      rows,
      ...(controls ? { controls } : {}),
      ...(frozen?.fingerprinted || called.fingerprinted ? { fingerprinted: true as const } : {}),
      ...(lasting && rows.length === 0 && (actedOnWords || call.row !== undefined) ? { listBefore: this.ties.newestRead() } : {}),
      lookedSince: false,
      at: this.now(),
      ...(actedOnWords ? { actedOnWords } : {}),
      ...(this.place?.path !== undefined ? { placePath: this.place.path } : {})
    };
    this.targets.hold(entry, forms);
    return entry;
  }

  /** The count the request asks for this act, read once, at its first landing. A call about a row has none: it is one per row. */
  private readCount(entry: AutomationStudioAttemptActEntry, call: AutomationStudioAttemptActCall, called: Identity): void {
    if (called.rows.length > 0) return;
    const asked = this.asked?.(call);
    if (asked === undefined || !Number.isSafeInteger(asked) || asked < 2) return;
    entry.asked = asked;
    entry.landings = entry.state === "landed" ? 1 : 0;
  }

  /** A press on a row nothing named, held on the rows of its list the read at hand shows changed (header). */
  private tieByChange(entry: AutomationStudioAttemptActEntry, read: readonly string[]): void {
    const changed = entry.listBefore!.filter((row) => !read.includes(row));
    if (changed.length === 0 && entry.listBefore!.length > 0 && entry.unmarked !== true) {
      entry.unmarked = true;
      automationStudioLlmStepLogNote(`A lasting act could not be tied to a row: ${entry.actions[0] ?? "unnamed"}`);
    }
    if (changed.length === 0 || changed.length === entry.listBefore!.length) return;
    entry.rows = changed;
    if (changed.length === 1) entry.rowIdentity = changed[0]!;
    delete entry.listBefore;
  }

  private tieLate(entry: AutomationStudioAttemptActEntry): void {
    const named = entry.actedOnWords ? this.ties.ofWords(entry.actedOnWords) : [];
    const byNode = this.targets.rowsOf(entry.targets);
    const rows = byNode.length > 0 ? byNode : named.length > 0 ? named : entry.placePath ? this.ties.ofPath(entry.placePath) : [];
    if (rows.length === 0) return;
    entry.rows = rows;
    if (rows.length === 1) entry.rowIdentity = rows[0]!;
  }

  /** Writes the whole record, after any write under way (`./writes.ts`). Resolves with whether a write that holds this change was done. */
  private changed(): Promise<boolean> {
    return this.writes.changed();
  }
}

/** A call that says it lasts: it declared a class, or claims an instructed act. */
function declaresLasting(call: AutomationStudioAttemptActCall): boolean {
  return declaredClasses(call).length > 0 || typeof call.instructedAct === "string" && call.instructedAct.trim().length > 0;
}

/** The classes a call declared, those Core knows, in Core's order; a word that is not one (`none`) declares nothing. */
function declaredClasses(call: AutomationStudioAttemptActCall): AutomationStudioAttemptActClass[] {
  return readAttemptActClasses(call.consequences.filter((word) => readAttemptActClasses([word]) !== null).slice(0, 10)) ?? [];
}

/**
 * Whether the request asks for this act more times than it has landed, for a call that is about no row (header).
 * An act carried from an attempt that ended achieved has no room, whatever its count: the attempt said the task was done
 * and the judge agreed, and one press can land several (a quantity chosen before an add), so its landings say nothing of
 * what is left. Without this, the same words again pressed a landed count act once more (run-mw4eb5r3-a20f3542: 2 -> 4).
 * One carried from an attempt that did not finish (budget out, stopped, waiting) keeps its room, so the same words go on
 * to finish a count cut short: a task ends only with its result or its budget.
 */
function hasRoom(entry: AutomationStudioAttemptActEntry, identity: Identity): boolean {
  return !(entry.carried && entry.doneInAchieved) && identity.rows.length === 0 && entry.asked !== undefined && (entry.landings ?? 0) < entry.asked;
}

/** An act's words, with how many times it landed where the request asked for several: a judge and a person read this as the record of them all. */
function whatOf(entry: AutomationStudioAttemptActEntry): string {
  const landings = entry.landings ?? 0;
  return entry.asked !== undefined && landings > 1 ? `${entry.what} (${landings} times)` : entry.what;
}

/** Whether a refusal may rest on an entry: one that declared, or one an earlier attempt's answer says changed something that stays. */
function refusable(entry: AutomationStudioAttemptActEntry): boolean {
  return !entry.undeclared || entry.heldOnRepeat === true;
}

/** Every standing act a real run's call is the same act as, by its identity or a step name, in the record's order; one whose count has room is left out where the run counts (header). */
function carriedMatches(entries: readonly AutomationStudioAttemptActEntry[], call: ForRun, identity: Identity): AutomationStudioAttemptActEntry[] {
  const steps = new Set(call.steps ?? []);
  const room = (entry: AutomationStudioAttemptActEntry) => call.counted === true && entry.state === "landed" && hasRoom(entry, identity);
  return entries.filter((entry) => stands(entry) && !room(entry) && (matches(entry, identity) || ((entry.steps ?? []).some((step) => steps.has(step)) && sameStepAct(entry, identity))));
}

/**
 * Whether a step an act is named by is still that act's (header, "An act named by the step it became"): a plan key is a
 * position in its Flow, so the step's action must be one the act answers to, and where both name a control in words,
 * the words must agree. An act no call's parameters made (a trial's or a run's ledger, merged with no keys) is named by
 * its step alone, as it always was: its source named the step of the Flow it proved.
 */
function sameStepAct(entry: AutomationStudioAttemptActEntry, identity: Identity): boolean {
  if (entry.keys.length === 0) return true;
  if (entry.actions.length > 0 && !entry.actions.includes(identity.actionId)) return false;
  return !(entry.controls && identity.controls) || identity.controls.some((words) => entry.controls!.includes(words));
}

/** Whether a refusal rests on this entry only because an earlier attempt's answer said its undeclared press changed something that stays (header, "A held press on a replay"). */
function heldToALook(entry: AutomationStudioAttemptActEntry): boolean {
  return entry.undeclared === true && entry.heldOnRepeat === true;
}

/** Whether an entry holds an act that happened or may have, and that a refusal may rest on. */
function stands(entry: AutomationStudioAttemptActEntry): boolean {
  return refusable(entry) && (entry.state === "landed" || entry.state === "may_have_landed");
}

/** Whether an identity is this entry's act (header). */
function matches(entry: AutomationStudioAttemptActEntry, identity: Identity): boolean {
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

/** Whether what a call is foreseen to be is this entry's act (header). */
function matchesForeseen(entry: AutomationStudioAttemptActEntry, foreseen: Foreseen, path: string | undefined): boolean {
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

/** An entry as the contract's act, with nothing it does not name. */
function contractAct(entry: AutomationStudioAttemptActEntry): AutomationStudioAttemptAct {
  return {
    id: entry.id, what: whatOf(entry), where: entry.where, classes: [...entry.classes], state: entry.state,
    ...(entry.rowIdentity !== undefined ? { rowIdentity: entry.rowIdentity } : {}),
    ...(entry.undo ? { undo: { how: entry.undo.how } } : {})
  };
}
