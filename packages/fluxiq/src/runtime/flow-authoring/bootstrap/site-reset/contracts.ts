// What the build's permission wrapper and the site-reset ledger say to each
// other (t462: a build resets the site before it re-runs its Flow; user,
// 2026-10-12).
//
// A trial is judged against the state recorded just before it and the change
// asked for (t775; user, 2026-10-27), so the site is put back only where that
// before-state cannot make a trial meaningful, or when the person asks: then
// the model undoes exactly the lasting acts this build made, through the
// site's own controls, and nothing that was there before it began. An
// exploration call that undoes one names that act under `undoes` on its
// `core.run_node` input. The ledger reads the claim; the permission wrapper
// (`../action-permissions.ts`) strips the key before the domain sees the call,
// hands the gate the classes undoing that act may do unasked, and tells the
// ledger what every call it ran did. Only the ledger decides which act a claim
// may name: the gate never learns what an act was. The candidate build's own
// reset (its start check, its trial decision and the acts it named) went with
// that build (t1114 B8b).

import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionConsequence, AutomationStudioActionEffect } from "../../../action-permission-requests/index.ts";
import type { AutomationStudioSiteResetAdmissionDeclared, AutomationStudioSiteResetStepAsk, AutomationStudioSiteResetWitnessStamp } from "../reset-admission/index.ts";
import type { AutomationStudioSiteResetCollection, AutomationStudioSiteResetValueWitness } from "../reset-settlement/index.ts";

// The `undoes` key moved to `../reset-settlement/undoes-key.ts` (t743), which the settle words say it from; it stays
// exported here for the callers that import this file directly (`../action-permissions.ts`).
export { AUTOMATION_STUDIO_SITE_RESET_UNDOES_KEY } from "../reset-settlement/index.ts";

/** One undo, as the permission gate is told it: the act it reverses, and the gated classes reversing that act may do without asking. */
export type AutomationStudioSiteResetUndo = { act: string; allowed: readonly AutomationStudioActionConsequence[] };

/**
 * Where a control sits, as the domain declared it (t475): opaque tokens for the
 * item -- row, card, list item -- and the dialog, compared only for equality.
 * Absent where the control sits in no item, or in no dialog. Two absent items
 * are never the same item (t479).
 *
 * And what it is about (t719), as opaque tokens of one kind, so either may
 * equal the other: `subject`, the title of the item it sits in, or for a
 * control in no item the nearest titled part of the page around it; `page`,
 * what its page is about (its main heading). An act whose effect shows on
 * another page or in another list -- an add from a detail page whose line
 * appears in the basket, a line moved to a saved list -- has no item an undo
 * there can match, and is tied to that undo by these instead (`./ledger.ts`,
 * `target`). Absent where the domain found none.
 *
 * And the control itself (L1 reset settlement): `place`, the opaque slot it
 * occupies on its page, which every read of that page reports its controls by
 * (`AutomationStudioSiteResetRead.controls`), and `state`, a digest of its own
 * state there (name, pressed, checked, selected) just before the act. A press
 * that turned that state into another one at the same place is a toggle the
 * ledger can see come back (`../reset-settlement/`). Absent where the domain gave none.
 */
export type AutomationStudioSiteResetSpot = { item?: string; dialog?: string; subject?: string; page?: string; scope?: string; resource?: string; place?: string; state?: string };

/**
 * What an undo call may do to the control the domain is about to act on
 * (t475), read before the press: admitted with the gated classes it may do
 * unasked, or refused with the evidence the model is answered with, and the
 * control is never acted on. `on` says why it was admitted:
 *
 * - `created`: an item the act itself made, proven by the act's own page
 *   before and after it; the one place an unasked removal is allowed.
 * - `own`: the act's own item and dialog -- the same row, the same layer.
 * - `follow_up`: a control in a dialog, with no item, after an undo of the
 *   same act landed on its own or created item: the site asking to confirm.
 * - `moving`: nothing lasting and no item -- going to a page, opening a view.
 * - `subject`: a control about what the act was about (t719), by a positive
 *   match of their `subject` tokens -- the act's `page` too where it sat in no
 *   item -- with a class that reverses the act's; nothing unasked.
 * - `step`: for an act witnessed by a value its press replaced (t772), a press
 *   declaring nothing lasting on the act's own page -- choosing the value it
 *   replaced before its own control confirms it: a step toward the undo, never
 *   an undo, so it counts no attempt (`./ledger.ts`, `explored`).
 */
export type AutomationStudioSiteResetTarget =
  | { kind: "admit"; on: "created" | "own" | "follow_up" | "moving" | "subject" | "step"; allowed: readonly AutomationStudioActionConsequence[] }
  | { kind: "refused"; evidence: JsonObject & { code: string } };

/**
 * How the ledger reads a call's `undoes` value: `none` when the call names no
 * act; `refused`, with the evidence the model is answered with instead of the
 * call running, when it names no act of this build that may be undone now; and
 * otherwise the undo the gate is told.
 */
export type AutomationStudioSiteResetClaim =
  | { kind: "none" }
  | { kind: "refused"; evidence: JsonObject }
  | { kind: "undo"; undo: AutomationStudioSiteResetUndo };

/** What the permission gate read of the action a call put to it, as Core answered it. */
export type AutomationStudioSiteResetDeclared = {
  permitted: boolean;
  effect: AutomationStudioActionEffect;
  consequences: readonly AutomationStudioActionConsequence[];
  /** The control as the gate carries it to a person: `name` is null where it was withheld. `item`, `dialog`, `subject` and `page` are the domain's opaque tokens (t475, t719). */
  control: { name: string | null; kind: string | null } & AutomationStudioSiteResetSpot;
  verb: string;
};

/** One exploration call that ran, as the build's permission wrapper tells the ledger. */
export type AutomationStudioSiteResetExplored = {
  callId: string;
  toolId: string;
  /** Registered operation that landed; repeated effects are grouped only on the same control and source. */
  operation?: string;
  /** The act this call undoes, when its claim was read as an undo. */
  undoes?: string;
  /** The last action the domain put to the gate for this call; absent when it put none. */
  declared?: AutomationStudioSiteResetDeclared;
  /** The call applied an effect and did not answer `ok: false`. */
  landed: boolean;
  /** For an undo, why its control was admitted (`AutomationStudioSiteResetTarget`). */
  on?: Extract<AutomationStudioSiteResetTarget, { kind: "admit" }>["on"];
  /** The `resetDestination` ref the call named: where its own act's effect would show or, under `undoes`, the named act's; the ledger keeps it (F1). */
  resetDestination?: string;
  /** An out slot the ledger fills (t791 fix 3): Core's note about this call's press, which the permission wrapper puts beside the tool's answer. */
  note?: JsonObject;
};

/** The ledger, as the build's permission wrapper sees it. */
export type AutomationStudioSiteResetCalls = {
  /** A builder-only recoverable precondition, independent of lasting-act permission. */
  createBaseline?(declared: Pick<AutomationStudioSiteResetDeclared, "effect" | "consequences" | "control">, reference: unknown): { kind: "admit" } | { kind: "refused"; evidence: JsonObject & { code: string } };
  /** The refs the latest read printed; `page` marks a page read whole, not a list on it (t791). */
  destinationReceipts?(): Array<{ ref: string; ordinal: number; count: number; page?: true }>;
  /** `resetDestination`: the ref the same call names, refused before it runs when no receipt printed it (rerun round 2); callers forward it. */
  claim(undoes: unknown, resetDestination?: unknown): AutomationStudioSiteResetClaim;
  /** Asked, for an undo, of each action the domain puts to the gate, before it acts (t475). */
  target(act: string, declared: { effect: AutomationStudioActionEffect; consequences: readonly AutomationStudioActionConsequence[]; control: AutomationStudioSiteResetSpot }): AutomationStudioSiteResetTarget;
  explored(call: AutomationStudioSiteResetExplored): void;
  /**
   * The step door of the one admission (t751 R3): asked of a lasting plan step's declaration at submission (`operation`: the
   * step's registered definition), it answers the witness stamp its node carries, or none where the step has no witness or
   * needs none. It never refuses: a trial of a step whose stamp is missing runs, judged by its end view (t791 fix 4). `ask`:
   * the step's node (`ref`, `<subflow>.<node>`) and an out slot: where the answer is no stamp the ledger fills `gap` with
   * whether a call in the step's own tab can make a witness (t791 fix 2, `../reset-admission/step/gaps.ts`), and the
   * builder's words for it; the submission says them as a note on the accepted revision.
   */
  admitStep?(declared: AutomationStudioSiteResetAdmissionDeclared, operation?: string, ask?: AutomationStudioSiteResetStepAsk): AutomationStudioSiteResetWitnessStamp | undefined;
};

/** One read of the target where it stands (`startState`): its opaque state, what differs from the state it was given, and where it was read. */
export type AutomationStudioSiteResetRead = {
  state: JsonObject;
  differs: string[];
  location?: string;
  lines?: AutomationStudioSiteResetLines;
  /** The opaque tokens of the items -- rows, cards -- on the page, in the same form a declaration's `control.item` takes (t475). */
  items?: string[];
  /** All subjects on this observed scope, including singleton and hidden records. With `scope` and `resource`, the read is also a reading of the whole page (`./page-collection.ts`, t791); none is an empty page. */
  subjects?: string[];
  /** Positively complete, resource-bound collection inventories; only these can witness absence. */
  collections?: AutomationStudioSiteResetCollection[];
  scope?: string;
  /** Trusted opaque resource identity shared across locations; never a page-supplied id. */
  resource?: string;
  /**
   * The page's stateful controls (L1): for each control place on this page,
   * how many visible controls there show each state token. A place absent here
   * has no such control on this page now. Opaque tokens and counts only.
   */
  controls?: Record<string, Record<string, number>>;
  /**
   * The values the page shows (t772 value witness): for each value's place on this page, an opaque token of what it shows
   * there now; places and values are opaque tokens (`../reset-settlement/values-of.ts`). Stateful controls are read by
   * `controls`, not here.
   */
  values?: Record<string, string>;
  /**
   * The client's own reading of what the call just before this read did (CC4, P4), raw: Core parses it tolerantly into the
   * act's effect and drops whatever is malformed. Absent: Core derives what it can from `controls`, as before.
   */
  effect?: unknown;
};

/**
 * The same differences as the lines themselves, when the domain gives them
 * (t471): those the earlier state had that are gone, and those that are new.
 * Opaque strings to Core, compared only for equality, so it can tell which act
 * changed which line -- a total two acts both changed is one line -- without
 * reading the domain's words.
 */
export type AutomationStudioSiteResetLines = { gone: string[]; added: string[] };

/**
 * One lasting act a trial made, as the ledger reads it (`AutomationStudioCandidateTrialAct`, `../candidate/contracts.ts`).
 * `possible`: its step declared no lasting class but changed its own page, so it is possibly lasting (`./ledger.ts`, t593).
 * Where its step's control sat and the items it made, when the step's state diff said so (t598).
 */
export type AutomationStudioSiteResetTrialAct = {
  step: number;
  definitionId: string;
  label?: string;
  control?: string;
  consequences: readonly AutomationStudioActionConsequence[];
  possible?: true;
  /** Its step's witness stamp, as its plan node carried it (t751 R3). */
  witness?: AutomationStudioSiteResetWitnessStamp;
} & AutomationStudioSiteResetTrialActPlace;

/**
 * Where a trial step's act sat, and what it made (t598), read off that step's
 * own state diff (`../../service/candidate-trial/landed-acts.ts`), so an undo of
 * a trial's act is tied to its own item exactly as an explored act's is
 * (`./ledger.ts`, `target`): `spot` the item and dialog its control sat in,
 * `created` the items its own page showed after it that it had not shown
 * before. Absent where the diff said nothing of them; then no undo of it can
 * be tied to an item.
 */
export type AutomationStudioSiteResetTrialActPlace = {
  spot?: AutomationStudioSiteResetSpot;
  created?: string[];
  /** Domain-neutral opaque complete inventories captured immediately around this effect. */
  collections?: { before: NonNullable<AutomationStudioSiteResetRead["collections"]>; after: NonNullable<AutomationStudioSiteResetRead["collections"]> };
  /**
   * The step control's place (`spot.place`) as the page showed it just before and just after the step, and that page's scope (L1);
   * with the page's `location`, as a read carries it beside its `scope`, so a ledger that has read no page of it knows where to look.
   */
  controls?: { page: string; location?: string; before: Record<string, number>; after: Record<string, number> };
  /** The shown values the step replaced on its page, off its own diff, with that page's scope and location (t772 value witness). */
  values?: AutomationStudioSiteResetValueWitness;
  /**
   * Which pass of its loop the act was made in (t748), when its step ran in more than one pass of this trial: `number` the
   * pass among those the step ran in, from 1, of `of`. Each pass is its own step and act; this names them apart where
   * the control has no words. Absent for a step that ran once.
   */
  pass?: { number: number; of: number };
};
