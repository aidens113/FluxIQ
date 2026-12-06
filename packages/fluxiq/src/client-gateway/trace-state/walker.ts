// The state rule: a Flow's commands, one at a time, answered from one exploration's
// recording or refused with a classified gap (the study's section 4). It sees only
// the commands, never a live answer, so what it says can be compared with what the
// site said.
//
// 1. A read is answered only from the current state, by exact canonical input. The
//    nth repeat gets the nth recorded answer, then the last. A read gap does not end
//    the run. A state is searched in the order it was recorded: from where this run
//    last was, up to the next move or act that succeeded, so a page the recording saw
//    move by itself, there and back, is followed the way it went. A state reached by
//    another way is read by position and acts alone. A read the state holds no answer
//    for is offered to the domain's `computeRead` over that state's own reads, and
//    only after that is it a gap. Nothing is computed from another state's reads. Rows
//    computed to differ from the recorded read's say the recording took another path
//    from there, so any later act or read of rows is not vouched for (`afterChangedRows`).
// 2. A page move goes to the recorded state reached by that input from the same acts
//    done; a relative move must also start at the same node. From other acts: gap
//    `state_changed_by_act`, never an answer showing what the Flow did not cause. A
//    move that is not answered leaves the position unknown until a recorded absolute
//    move restores it. Only a recorded answer the domain says stands for this command
//    answers it (`recordedAnswerFits`); with none, gap `argument_mismatch`.
// 3. An act equals a recorded act not yet used, with its row. Used already: gap
//    `would_repeat_act`. Order is free only between siblings, the same act on rows
//    of one list. A recorded failure answers the same, unless the same call also
//    succeeded, and so does a recorded no-op (`act_recorded_no_effect`): it changed
//    nothing, so it is not used up and starts no state. Either answers only where it was
//    recorded: at the same place, with the same acts done, under rule 7, the nth repeat
//    with the nth and then the last. Anywhere else the act might land, so it is a gap and
//    the run is off the recording. Only a recorded answer the domain says stands for this
//    command answers it (`recordedAnswerFits`), as for a read: one that does not (a
//    recorded no-op, for a command that would act) is gap `argument_mismatch`, never a
//    landed act or a recorded failure, and the run is off the recording, since the act's
//    effect is unknown.
// 4. An act that was not recorded puts the run off the recording: every later command
//    is gap `after_unrecorded_act`.
// 5. The end check is `./end-check.ts`.
// 6. A recorded dismissal is answered and marked as maybe gone the next time.
// 7. A different wait is accepted when the recorded answer came inside it. A recorded
//    timeout under a longer wait is a gap, and so is a recorded answer that came after
//    this command would have stopped waiting.
// 8. Where the client came back and the recording does not hold what it showed (`unseen`),
//    nothing the run sends is compared with what it showed before it left: what the recording
//    would answer only from there is gap `client_view_not_recorded`, whatever else it differs in.
// 9. An act whose recorded answer was lost (`interrupted`, `unknown`, or `timed_out`) gives
//    no certainty whether it landed or did nothing: the run leaves the recording with gap
//    `act_answer_lost`, never `act_recorded_failure`.

import type { ClientGatewayTraceOperation } from "../trace-matcher/index.ts";
import { ClientGatewayTraceStateDoneActs } from "./done-acts.ts";
import { clientGatewayTraceStateLastOf } from "./last-of.ts";
import { ClientGatewayTraceStatePlacedEntries } from "./placed-entries.ts";
import type {
  ClientGatewayTraceStateAnswer,
  ClientGatewayTraceStateCommand,
  ClientGatewayTraceStateDomain,
  ClientGatewayTraceStateEntry,
  ClientGatewayTraceStateGapCode,
  ClientGatewayTraceStateNearest,
  ClientGatewayTraceStateRecording,
  ClientGatewayTraceStateSight,
  ClientGatewayTraceStateWalkOptions
} from "./types.ts";

export class ClientGatewayTraceStateWalker {
  private readonly recording: ClientGatewayTraceStateRecording;
  private readonly placed: ClientGatewayTraceStatePlacedEntries;
  private readonly domain: ClientGatewayTraceStateDomain;
  private readonly handles: (operation: ClientGatewayTraceOperation) => ClientGatewayTraceOperation;
  private readonly options: ClientGatewayTraceStateWalkOptions;
  private readonly usedActs = new Set<number>();
  /** Every recorded act this run was answered from that counts as done: a receipted one changes nothing. */
  private readonly doneActs: ClientGatewayTraceStateDoneActs;
  private readonly servedReads = new Map<string, number>();
  private readonly servedMoves = new Set<number>();
  /** The recorded failures and no-ops of acts this run was answered with. */
  private readonly servedRefusals = new Set<number>();
  /** The rows each read input was answered with, by identity, latest input last. */
  private readonly answeredRows = new Map<string, Set<string>>();
  private node: string;
  /** The recorded call this run last stood on: its place in time, within a state. */
  private cursor = -1;
  /** The furthest recorded call this run was answered from. */
  private reached = -1;
  private lastUsedAct: number | null = null;
  private offRecording = false;
  /** True only when `offRecording` began from `argument_mismatch` on an optional/one-time layer dismissal so a subsequent self-contained absolute place transition can still realign on the recording. */
  private recoverableByPlaceTransition = false;
  private positionLost = false;
  private rowsChanged = false;
  private beyondChangedRows = false;

  constructor(recording: ClientGatewayTraceStateRecording, domain: ClientGatewayTraceStateDomain, options: ClientGatewayTraceStateWalkOptions = { skippedActs: "gap" }) {
    this.recording = recording;
    this.domain = domain;
    this.placed = new ClientGatewayTraceStatePlacedEntries(recording, domain);
    this.doneActs = new ClientGatewayTraceStateDoneActs(options.skippedActs);
    this.handles = domain.handleScope(options.clock);
    this.options = options;
    this.node = recording.startNode;
  }

  /** The node the run stands on. */
  get currentNode(): string {
    return this.node;
  }

  /** The recorded acts this run used, by entry index. */
  get used(): readonly number[] {
    return [...this.usedActs].sort((left, right) => left - right);
  }

  /** This run's result: the rows of the read input it was last answered rows for, across the pages it read. */
  get rows(): readonly string[] {
    return [...([...this.answeredRows.values()].at(-1) ?? [])];
  }

  /** Whether this run went on, acting or reading rows, after a computed read changed the rows the recording went on from. */
  get afterChangedRows(): boolean {
    return this.beyondChangedRows;
  }

  /** Whether the next recorded call was sent where the client came back, before it had shown anything there (rule 8). */
  get standsBeforeUnseen(): boolean {
    return this.recording.entries[this.reached + 1]?.call.unseen === true;
  }

  /** Whether a read at this point would be refused whatever its input, because the run left the recording or lost its place. */
  get hasLeftRecording(): boolean {
    return this.offRecording || this.positionLost;
  }

  /** The answer to `sent`, sent on `sight`: what the run showed then, for a domain that reads it. */
  answer(sent: ClientGatewayTraceOperation, sight: ClientGatewayTraceStateSight | null = null, options?: { optional?: boolean | undefined }): ClientGatewayTraceStateAnswer {
    const command: ClientGatewayTraceStateCommand = { operation: this.handles(sent), sight, ...(options?.optional ? { optional: true } : {}) };
    const kind = this.domain.labelCall(command.operation, sight);
    const beforeUnseen = this.standsBeforeUnseen && !this.hasLeftRecording;
    const answer = kind === "read" ? this.read(command) : kind === "page_move" ? this.move(command) : this.act(command);
    if (answer.status === "gap" && beforeUnseen && answer.code !== "would_repeat_act") return { ...answer, code: "client_view_not_recorded" };
    if (answer.status === "answered" && answer.entry > this.reached) this.reached = answer.entry;
    if (this.rowsChanged && answer.status === "answered" && answer.computed === null && (kind === "act" || (this.recording.entries[answer.entry]!.reading.rows ?? []).length > 0)) this.beyondChangedRows = true;
    return answer;
  }

  private read(command: ClientGatewayTraceStateCommand): ClientGatewayTraceStateAnswer {
    const { operation, sight } = command;
    const recorded = this.placed.of("read", command);
    const is = this.same(command);
    if (this.offRecording) return gap("after_unrecorded_act", clientGatewayTraceStateLastOf(recorded, is)?.index ?? null, null);
    if (this.positionLost) return gap("after_unrecorded_move", clientGatewayTraceStateLastOf(recorded, is)?.index ?? null, null);
    const later = this.laterInThisState(recorded, is);
    if (later !== undefined) this.noteServed(later.node, later.key);
    const entry = later ?? this.nextRead(recorded, is);
    if (entry === undefined) {
      const same = recorded.filter(is);
      const computed = this.computedRead(command, same[0]?.key ?? this.domain.canonicalKey(operation, sight), this.readsOfThisState(operation));
      if (computed !== null) return computed;
      if (same.length === 0) return gap(this.placed.readsOfAction(operation.actionType).length > 0 ? "argument_mismatch" : "missing_transition", null, this.placed.nearest(command, "read"));
      const positioned = same.filter((candidate) => candidate.node === this.node);
      const refused = (positioned.at(-1) ?? same.at(-1))!;
      return gap(positioned.length > 0 ? "state_changed_by_act" : "other_position", refused.index, null);
    }
    this.node = entry.node;
    this.cursor = entry.index;
    const blocked = answerGap(entry, this.domain.waitMs(operation, sight), this.domain);
    if (blocked !== null) return gap(blocked, entry.index, null);
    if (!this.fits(command, entry)) return this.computedRead(command, entry.key, [entry]) ?? gap("argument_mismatch", entry.index, null);
    if (entry.reading.outcome === "succeeded" && (entry.reading.rows?.length ?? 0) > 0) this.noteRows(entry.key, entry.reading.rows!);
    return answered("read_same_state", entry, false, this.doneActs.missingOf(entry));
  }

  /** The recorded reads of this action in the state this run stands in: where it is, with the acts it has done. */
  private readsOfThisState(operation: ClientGatewayTraceOperation): readonly ClientGatewayTraceStateEntry[] {
    if (this.options.skippedActs === "tolerate") return [];
    return this.placed.readsOfAction(operation.actionType).filter((entry) => this.doneActs.areThoseOf(entry) && this.isHere(entry));
  }

  /** The domain's answer computed from `reads`, or `null` when it would need the page. What was withheld at capture is never read. */
  private computedRead(command: ClientGatewayTraceStateCommand, key: string, reads: readonly ClientGatewayTraceStateEntry[]): ClientGatewayTraceStateAnswer | null {
    const usable = reads.flatMap((entry) => (entry.call.answer !== null && !entry.call.redacted ? [{ entry: entry.index, operation: entry.call.operation, answer: entry.call.answer, sight: entry.call.before ?? null }] : []));
    if (usable.length === 0) return null;
    const computed = this.domain.computeRead(command.operation, usable, command.sight);
    if (computed === null) return null;
    const source = this.recording.entries[computed.from]!;
    this.node = source.node;
    if (computed.from > this.cursor) this.cursor = computed.from;
    if (this.rowsChanged) this.beyondChangedRows = true;
    if (!sameRows(computed.rows, source.reading.rows ?? [])) this.rowsChanged = true;
    if (computed.rows.length > 0) this.noteRows(key, computed.rows);
    return { status: "answered", rule: "read_computed", entry: source.index, mayBeGoneNextTime: false, skippedActs: this.doneActs.missingOf(source), computed };
  }

  private move(command: ClientGatewayTraceStateCommand): ClientGatewayTraceStateAnswer {
    const { operation, sight } = command;
    const recorded = this.placed.of("page_move", command);
    const is = this.same(command);
    const absolute = this.domain.pageMoveForm(operation, sight) === "absolute";
    if (this.offRecording && !(absolute && this.recoverableByPlaceTransition)) return gap("after_unrecorded_act", clientGatewayTraceStateLastOf(recorded, is)?.index ?? null, null);
    const placedHere = (entry: ClientGatewayTraceStateEntry): boolean => absolute || this.isHere(entry);
    const inState = absolute || !this.positionLost ? recorded.filter((entry) => this.doneActs.areThoseOf(entry) && placedHere(entry)) : [];
    const answers = (entry: ClientGatewayTraceStateEntry): boolean => is(entry) && this.fits(command, entry);
    const entry = nextOf(inState.filter((candidate) => candidate.reading.outcome === "succeeded"), answers, this.servedMoves) ?? nextOf(inState.filter((candidate) => candidate.reading.outcome !== "succeeded"), answers, this.servedMoves);
    if (entry === undefined) {
      const same = recorded.filter(is);
      if (same.length > 0 && !absolute && this.positionLost) return gap("after_unrecorded_move", same.at(-1)!.index, null);
      this.positionLost = true;
      this.recoverableByPlaceTransition = false;
      if (same.length === 0) return gap("missing_transition", null, this.placed.nearest(command, "page_move"));
      const unfit = clientGatewayTraceStateLastOf(inState, is);
      if (unfit !== undefined) return gap("argument_mismatch", unfit.index, null);
      const placed = same.filter(placedHere);
      return gap(placed.length > 0 ? "state_changed_by_act" : "other_position", (placed.at(-1) ?? same.at(-1))!.index, null);
    }
    const blocked = answerGap(entry, this.domain.waitMs(operation, sight), this.domain);
    if (blocked !== null) {
      this.positionLost = true;
      this.recoverableByPlaceTransition = false;
      return gap(blocked, entry.index, null);
    }
    this.servedMoves.add(entry.index);
    if (entry.reading.outcome !== "succeeded") return answered("page_move_recorded_failure", entry, false, 0);
    this.cursor = entry.index;
    this.node = entry.nodeAfter;
    this.positionLost = false;
    this.offRecording = false;
    this.recoverableByPlaceTransition = false;
    return answered("page_move", entry, false, this.doneActs.missingOf(entry));
  }

  private act(command: ClientGatewayTraceStateCommand): ClientGatewayTraceStateAnswer {
    const { operation, sight } = command;
    const recorded = this.placed.of("act", command);
    const is = this.same(command);
    if (this.offRecording) return gap("after_unrecorded_act", clientGatewayTraceStateLastOf(recorded, is)?.index ?? null, null);
    if (this.positionLost) return this.leave("after_unrecorded_move", clientGatewayTraceStateLastOf(recorded, is)?.index ?? null);
    const lastUsed = this.lastUsedAct === null ? null : this.recording.entries[this.lastUsedAct]!;
    const inTurn = (candidate: ClientGatewayTraceStateEntry): boolean => lastUsed === null || candidate.index > lastUsed.index || candidate.siblingKey === lastUsed.siblingKey;
    const entry = recorded.find((candidate) => candidate.reading.outcome === "succeeded" && !this.usedActs.has(candidate.index) && inTurn(candidate)
      && this.doneActs.areThoseOfApartFromSiblings(candidate) && this.isHere(candidate) && is(candidate) && this.fits(command, candidate));
    if (entry === undefined) return this.unlandedAct(command, recorded, is, inTurn);
    const blocked = answerGap(entry, this.domain.waitMs(operation, sight), this.domain);
    if (blocked !== null) return this.leave(blocked, entry.index);
    const skipped = this.doneActs.missingOf(entry);
    this.cursor = entry.index;
    this.usedActs.add(entry.index);
    const rank = this.placed.rankOf(entry.index);
    if (rank !== undefined) this.doneActs.add(rank, entry.siblingKey);
    if (this.lastUsedAct === null || entry.index > this.lastUsedAct) this.lastUsedAct = entry.index;
    this.node = entry.nodeAfter;
    return answered("act", entry, entry.oneTimeLayer, skipped);
  }

  /** An act no recorded one that landed answers: by the failure or no-op recorded for it here, else with why none does. */
  private unlandedAct(command: ClientGatewayTraceStateCommand, recorded: readonly ClientGatewayTraceStateEntry[], is: (entry: ClientGatewayTraceStateEntry) => boolean, inTurn: (entry: ClientGatewayTraceStateEntry) => boolean): ClientGatewayTraceStateAnswer {
    const { operation, sight } = command;
    const answers = (entry: ClientGatewayTraceStateEntry): boolean => is(entry) && this.fits(command, entry);
    const landed = recorded.filter((entry) => entry.reading.outcome === "succeeded" && answers(entry));
    if (landed.length > 0) {
      const unused = landed.filter((entry) => !this.usedActs.has(entry.index));
      if (unused.length === 0) return gap("would_repeat_act", landed.at(-1)!.index, null);
      const here = unused.filter((entry) => this.isHere(entry));
      if (here.length === 0) return this.leave("other_position", unused[0]!.index);
      const inOrder = here.filter(inTurn);
      return inOrder.length === 0 ? this.leave("act_out_of_order", here[0]!.index) : this.leave("state_changed_by_act", inOrder[0]!.index);
    }
    const refusals = recorded.filter((entry) => entry.reading.outcome !== "succeeded" && this.isHere(entry) && this.doneActs.areThoseOfApartFromSiblings(entry));
    const refused = nextOf(refusals, answers, this.servedRefusals);
    if (refused === undefined) {
      const same = recorded.filter(is);
      if (same.length === 0) return this.leave(this.placed.hasLandedSibling(this.domain.siblingKey(operation, sight)) ? "other_row" : "missing_transition", null, this.placed.nearest(command, "act"));
      const fitting = same.filter((entry) => this.fits(command, entry));
      if (fitting.length === 0) {
        const recoverable = command.optional === true || same.some((entry) => entry.oneTimeLayer);
        return this.leave("argument_mismatch", same.at(-1)!.index, null, recoverable);
      }
      const here = fitting.filter((entry) => this.isHere(entry));
      return this.leave(here.length === 0 ? "other_position" : "state_changed_by_act", (here.at(-1) ?? fitting.at(-1))!.index);
    }
    const blocked = answerGap(refused, this.domain.waitMs(operation, sight), this.domain);
    if (blocked !== null) return this.leave(blocked, refused.index);
    this.servedRefusals.add(refused.index);
    return answered(refused.reading.outcome === "no_effect" ? "act_recorded_no_effect" : "act_recorded_failure", refused, false, 0);
  }

  /** A gap that puts the run off the recording. */
  private leave(code: ClientGatewayTraceStateGapCode, refusedEntry: number | null, nearest: ClientGatewayTraceStateNearest | null = null, recoverableByPlaceTransition = false): ClientGatewayTraceStateAnswer {
    this.offRecording = true;
    this.recoverableByPlaceTransition = recoverableByPlaceTransition;
    return gap(code, refusedEntry, nearest);
  }

  /** Whether a recorded call of this command's group is this command, by the domain's own comparison where it has one, else by key: each asked once. */
  private same(command: ClientGatewayTraceStateCommand): (entry: ClientGatewayTraceStateEntry) => boolean {
    const { domain } = this;
    if (domain.sameCall === undefined) return () => true;
    const asked = new Map<number, boolean>();
    return (entry) => {
      const held = asked.get(entry.index);
      if (held !== undefined) return held;
      const is = domain.sameCall!(command, entry.call);
      asked.set(entry.index, is);
      return is;
    };
  }

  /** Whether a recorded call's answer stands for this command. */
  private fits({ operation, sight }: ClientGatewayTraceStateCommand, entry: ClientGatewayTraceStateEntry): boolean {
    return this.domain.recordedAnswerFits(operation, entry.call.answer, { sight, recorded: entry.call });
  }

  /** The next read of this input after this run's place in time, within the state it stands in. */
  private laterInThisState(recorded: readonly ClientGatewayTraceStateEntry[], is: (entry: ClientGatewayTraceStateEntry) => boolean): ClientGatewayTraceStateEntry | undefined {
    const end = this.placed.endAfter(this.cursor);
    for (let at = firstAfter(recorded, this.cursor); at < recorded.length && recorded[at]!.index < end; at += 1) {
      const entry = recorded[at]!;
      if (this.doneActs.areThoseOf(entry) && is(entry)) return entry;
    }
    return undefined;
  }

  /** Whether an entry was made where a move or act may stand: at the run's own node, or in the rest of its state in time. */
  private isHere(entry: ClientGatewayTraceStateEntry): boolean {
    return entry.node === this.node || this.placed.standsAt(entry.node, this.cursor);
  }

  /** A read at the node the run stands on, by position and acts alone: the next unused one, then the last. */
  private nextRead(recorded: readonly ClientGatewayTraceStateEntry[], is: (entry: ClientGatewayTraceStateEntry) => boolean): ClientGatewayTraceStateEntry | undefined {
    const here = recorded.filter((entry) => entry.node === this.node && this.doneActs.areThoseOf(entry) && is(entry));
    if (here.length === 0) return undefined;
    return here[Math.min(this.noteServed(this.node, here[0]!.key), here.length - 1)]!;
  }

  /** Counts a read of this input at a node, with these acts done; answers how many came before it. */
  private noteServed(node: string, key: string): number {
    const servedKey = `${node}\n${this.doneActs.count}\n${key}`;
    const served = this.servedReads.get(servedKey) ?? 0;
    this.servedReads.set(servedKey, served + 1);
    return served;
  }

  private noteRows(key: string, rows: readonly string[]): void {
    const held = this.answeredRows.get(key) ?? new Set<string>();
    this.answeredRows.delete(key);
    for (const row of rows) held.add(row);
    this.answeredRows.set(key, held);
  }
}

/** The first of `entries` that answers and was not served yet, else the last that answers. */
function nextOf(entries: readonly ClientGatewayTraceStateEntry[], answers: (entry: ClientGatewayTraceStateEntry) => boolean, served: ReadonlySet<number>): ClientGatewayTraceStateEntry | undefined {
  return entries.find((entry) => !served.has(entry.index) && answers(entry)) ?? clientGatewayTraceStateLastOf(entries, answers);
}

/** Where the entries made after `index` begin, in a list in the order they were recorded. */
function firstAfter(entries: readonly ClientGatewayTraceStateEntry[], index: number): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (entries[middle]!.index > index) high = middle;
    else low = middle + 1;
  }
  return low;
}

function sameRows(left: readonly string[], right: readonly string[]): boolean {
  const rights = new Set(right);
  const lefts = new Set(left);
  return lefts.size === rights.size && [...lefts].every((row) => rights.has(row));
}

/** Whether a recorded answer may stand for this command at all: what was withheld, and rule 7. */
function answerGap(entry: ClientGatewayTraceStateEntry, waitMs: number | null, domain: ClientGatewayTraceStateDomain): ClientGatewayTraceStateGapCode | null {
  if (entry.call.unseen === true) return "client_view_not_recorded";
  if (entry.call.redacted) return "redacted_input";
  if (entry.call.answer === null) return "incomplete_capture";
  if (entry.kind === "act" && entry.reading.lost) return "act_answer_lost";
  if (waitMs === null) return null;
  const answeredAfter = entry.call.latencyMs;
  if (answeredAfter === null) return null;
  // The recorded call's own wait was as long, and it got this answer: the clock of a look-before-it is not this command's.
  const recordedWait = domain.waitMs(entry.call.operation, entry.call.before);
  if (entry.reading.timedOut) return waitMs > (recordedWait ?? answeredAfter) ? "wait_longer_than_recorded" : null;
  if (recordedWait !== null && waitMs >= recordedWait) return null;
  return answeredAfter > waitMs ? "wait_shorter_than_recorded" : null;
}

function gap(code: ClientGatewayTraceStateGapCode, refusedEntry: number | null, nearest: ClientGatewayTraceStateNearest | null): ClientGatewayTraceStateAnswer {
  return { status: "gap", code, refusedEntry, nearest };
}

function answered(rule: Extract<ClientGatewayTraceStateAnswer, { status: "answered" }>["rule"], entry: ClientGatewayTraceStateEntry, mayBeGoneNextTime: boolean, skippedActs: number): ClientGatewayTraceStateAnswer {
  return { status: "answered", rule, entry: entry.index, mayBeGoneNextTime, skippedActs, computed: null };
}
