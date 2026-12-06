// The loop's record of what each call did on the page it found (`../outcomes.ts`).
import { describe, expect, it } from "vitest";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { JsonValue } from "../../../../core/index.ts";
import { automationStudioLlmEvidenceRepeatGuard, type AutomationStudioLlmEvidenceCallOutcome } from "../outcomes.ts";
import { automationStudioLlmEvidenceRetriesLater } from "../retry-later.ts";
import { automationStudioLlmEvidenceParseToolExecutionResult } from "../../evidence-loop-decision.ts";

const temporaryFailure: AutomationStudioFailureRecord = { category: "action_failed", code: "service.temporary", retryable: true, effect: "unacted", transient: true };

const call = (over: Partial<AutomationStudioLlmEvidenceCallOutcome> = {}): AutomationStudioLlmEvidenceCallOutcome => ({
  callId: "c1", toolId: "core.run_node", input: { node: "web.click", parameters: { target: "t7" } },
  stateBefore: "s1", stateAfter: "s1", effect: "mutate", proposes: true, effectApplied: false, refused: true,
  resultCode: "web.action.rejected.target_covered", ...over
});

describe("what a call did on the page it found", () => {
  it("blocks the same call on the same page after it failed, whatever the key order, and says how it went", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(call());
    expect(guard.blocks("core.run_node", { parameters: { target: "t7" }, node: "web.click" })).toEqual({ callId: "c1", outcome: "failed", resultCode: "web.action.rejected.target_covered" });
    expect(guard.blocks("core.run_node", { node: "web.click", parameters: { target: "t8" } })).toBeUndefined();
  });

  it("blocks a call that changed nothing, and lets one that changed the page be made again on the page it left", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(call({ effect: "observe", proposes: true, effectApplied: true, refused: false, resultCode: "web.inspect.succeeded" }));
    expect(guard.blocks("core.run_node", call().input)?.outcome).toBe("changed_nothing");
    const moved = automationStudioLlmEvidenceRepeatGuard();
    moved.recorded(call({ callId: "c2", stateAfter: "s2", effectApplied: true, refused: false, resultCode: "web.action.succeeded" }));
    expect(moved.blocks("core.run_node", call().input)).toBeUndefined();
  });

  it("never blocks a look, a page it has not seen, or a validated temporary unacted outcome", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(call({ effect: "observe", proposes: false, effectApplied: false, refused: false }));
    expect(guard.blocks("core.run_node", call().input)).toBeUndefined();
    for (const resultCode of ["web.action.rejected.rate_limited", "web.action.rejected.target_disabled", "web.action.rejected.page_loading"]) {
      const later = automationStudioLlmEvidenceRepeatGuard();
      later.recorded(call({ resultCode, failure: temporaryFailure }));
      expect(later.blocks("core.run_node", call().input), resultCode).toBeUndefined();
    }
    const unseen = automationStudioLlmEvidenceRepeatGuard();
    unseen.recorded(call({ stateBefore: undefined, stateAfter: undefined }));
    expect(unseen.blocks("core.run_node", call().input)).toBeUndefined();
  });

  it("leaves a trial that ran and may be tested again to the gate that answered it, even after a look on the same page", () => {
    const trial = { toolId: "core.test_candidate", input: { revision: 1, digest: "d1" }, stateBefore: undefined, stateAfter: undefined, effectApplied: true, resultCode: "candidate.trial_execution_failed" };
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.seen("s1");
    guard.recorded(call({ ...trial, ownRetestBound: true }));
    expect(guard.blocks(trial.toolId, trial.input)).toBeUndefined();
    guard.recorded(call({ callId: "look", input: { look: true }, effect: "observe", proposes: false, effectApplied: false, refused: false }));
    expect(guard.blocks(trial.toolId, trial.input)).toBeUndefined();
    // Nothing else lets it through: not the words, not the claim from a call that did nothing, and not a trial past the gate's bound.
    const refused: Array<Partial<AutomationStudioLlmEvidenceCallOutcome>> = [{ resultReason: "retry_allowed" }, {}, { ownRetestBound: true, effectApplied: false }];
    for (const over of refused) {
      const other = automationStudioLlmEvidenceRepeatGuard();
      other.seen("s1");
      other.recorded(call({ ...trial, ...over }));
      expect(other.blocks(trial.toolId, trial.input)?.outcome, JSON.stringify(over)).toBe("failed");
    }
  });

  it("reads ownRetestBound only as the literal true, dropping anything else without refusing the result", () => {
    const parsed = (ownRetestBound: JsonValue) => automationStudioLlmEvidenceParseToolExecutionResult({ kind: "llm_evidence_tool_execution", evidence: {}, effectApplied: true, ownRetestBound }, "mutate");
    expect(parsed(true)).toMatchObject({ ownRetestBound: true });
    for (const value of ["true", 1, false]) {
      expect(parsed(value)).toBeDefined();
      expect(parsed(value)).not.toHaveProperty("ownRetestBound");
    }
  });

  it("does not interpret result codes or reasons as temporary failure facts", () => {
    for (const words of ["rate_limited", "target_disabled", "page_loading", "retry_allowed", "service_timeout", "busy_try_again"]) {
      const guard = automationStudioLlmEvidenceRepeatGuard();
      guard.recorded(call({ resultCode: `client.${words}`, resultReason: words }));
      expect(guard.blocks("core.run_node", call().input)?.outcome, words).toBe("failed");
      guard.amended({ signature: "A", draft: "D", changed: false, callId: "rerun.1", resultCode: words, resultReason: words, effectApplied: false });
      expect(guard.amendmentBlocks("A", "D")?.outcome, words).toBe("same_amendment");
    }
  });

  it("keeps recorded calls and amendment reruns cautious when any required safety fact is absent or contradictory", () => {
    const { transient: _temporary, ...notTemporary } = temporaryFailure;
    const { effect: _effect, ...unknownEffect } = temporaryFailure;
    const unsafe: Array<[string, Partial<AutomationStudioLlmEvidenceCallOutcome>]> = [
      ["nontransient", { failure: notTemporary }],
      ["nonretryable", { failure: { ...temporaryFailure, retryable: false } }],
      ["ambiguous", { failure: { ...temporaryFailure, effect: "ambiguous" } }],
      ["unknown effect", { failure: unknownEffect }],
      ["acted", { effectApplied: true }],
      ["person needed", { personNeeded: true }],
      ["policy refusal", { failure: { ...temporaryFailure, category: "blocked_by_capability_or_policy" } }],
      ["authentication refusal", { failure: { ...temporaryFailure, category: "auth_required" } }],
      ["certain no effect alone", { failure: { ...notTemporary, certainNoEffect: true } }]
    ];
    for (const [label, change] of unsafe) {
      const guard = automationStudioLlmEvidenceRepeatGuard();
      const outcome = call({ failure: temporaryFailure, ...change });
      guard.recorded(outcome);
      expect(guard.blocks("core.run_node", outcome.input), label).toBeDefined();
      guard.amended({ signature: "A", draft: "D", changed: false, callId: outcome.callId, effectApplied: outcome.effectApplied, failure: outcome.failure, personNeeded: outcome.personNeeded });
      expect(guard.amendmentBlocks("A", "D"), label).toBeDefined();
    }
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.amended({ signature: "A", draft: "D", changed: false, callId: "rerun.1", failure: temporaryFailure });
    expect(guard.amendmentBlocks("A", "D")).toBeDefined();
  });

  it("strictly validates the whole temporary signal, including malformed optional metadata", () => {
    for (const failure of [null, "temporary", { ...temporaryFailure, transient: false }, { ...temporaryFailure, transient: "true" }, { ...temporaryFailure, extra: true }, { ...temporaryFailure, expected: "" }, { ...temporaryFailure, evidenceDigest: "private" }]) {
      expect(automationStudioLlmEvidenceRetriesLater({ effectApplied: false, failure })).toBe(false);
    }
    expect(automationStudioLlmEvidenceRetriesLater({ effectApplied: false, failure: temporaryFailure })).toBe(true);
    expect(automationStudioLlmEvidenceRetriesLater({ effectApplied: undefined, failure: temporaryFailure })).toBe(false);
  });

  it("forgets the page when something moved it unseen, and keys on the last page seen when the call reported none", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(call());
    guard.moved();
    expect(guard.blocks("core.run_node", call().input)).toBeUndefined();
    guard.seen("s1");
    expect(guard.blocks("core.run_node", call().input)).toBeDefined();
    const bare = automationStudioLlmEvidenceRepeatGuard();
    bare.seen("s9");
    bare.recorded(call({ stateBefore: undefined, stateAfter: undefined }));
    expect(bare.blocks("core.run_node", call().input)?.callId).toBe("c1");
  });

  it("counts a call that ended where the same call from the same page ended before as no progress (lane D run 37: one address, eight times)", () => {
    const go = call({ input: { node: "web.navigate", parameters: { url: "u" } }, stateBefore: "s1", stateAfter: "s2", effectApplied: true, refused: false, resultCode: "web.action.succeeded" });
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(go);
    guard.seen("s1");
    // The first repeat runs: nothing yet says it will end the same way.
    expect(guard.blocks("core.run_node", go.input)).toBeUndefined();
    guard.recorded({ ...go, callId: "c2" });
    guard.seen("s1");
    expect(guard.blocks("core.run_node", go.input)).toEqual({ callId: "c2", outcome: "same_result", resultCode: "web.action.succeeded" });
    // Ending somewhere new is progress, and lifts it.
    guard.recorded({ ...go, callId: "c3", stateAfter: "s3" });
    guard.seen("s1");
    expect(guard.blocks("core.run_node", go.input)).toBeUndefined();
  });

  it("checks a call against the page it would run on when that is not the last one seen (a rerun put back to its step's page)", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(call());
    guard.seen("s5");
    expect(guard.state()).toBe("s5");
    expect(guard.blocks("core.run_node", call().input)).toBeUndefined();
    expect(guard.blocks("core.run_node", call().input, "s1")?.outcome).toBe("failed");
  });

  it("blocks a look only once it answered the same twice on one page, and counts looks in a row until anything else", () => {
    const look = call({ toolId: "find", input: { query: "Voltbay" }, effect: "observe", proposes: false, effectApplied: false, refused: false, resultCode: "web.inspect.succeeded", answer: "0 matches" });
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(look);
    expect(guard.blocks("find", look.input)).toBeUndefined();
    guard.recorded({ ...look, callId: "c2" });
    expect(guard.blocks("find", look.input)).toEqual({ callId: "c2", outcome: "same_answer", resultCode: "web.inspect.succeeded" });
    expect(guard.looks().map((one) => one.callId)).toEqual(["c1", "c2"]);
    // A different answer is not the same look answered again; a look on a page not seen ends the run.
    const other = automationStudioLlmEvidenceRepeatGuard();
    other.recorded(look);
    other.recorded({ ...look, callId: "c2", answer: "1 match" });
    expect(other.blocks("find", look.input)).toBeUndefined();
    other.recorded({ ...look, callId: "c3", stateBefore: undefined, stateAfter: undefined });
    expect(other.looks()).toEqual([]);
    guard.recorded(call({ callId: "c4" }));
    expect(guard.looks()).toEqual([]);
  });

  it("lets a call that failed only on a handle not yet shown run again once a later call showed or minted handles (run-musp39u8, C-B1)", () => {
    const read = call({ callId: "read-page3", input: { node: "web.output.dom-extract_list", parameters: { extractList: { handle: "extraction.4" } } }, effect: "observe", resultCode: "web.action.rejected.target_unobserved", resultReason: "handle_not_in_packet" });
    const detect = call({ callId: "detect-page3", toolId: "web.detect_repeating_structure", input: { target: "t2134" }, effect: "observe", proposes: false, effectApplied: false, refused: false, resultCode: "web.structure.detected", resultReason: undefined, answer: "{\"extraction\":\"extraction.4\"}" });
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(read);
    // Before anything showed the handle, the same read is still refused, and says why.
    expect(guard.blocks("core.run_node", read.input)).toEqual({ callId: "read-page3", outcome: "failed", resultCode: "web.action.rejected.target_unobserved", resultReason: "handle_not_in_packet", handleUnshown: true });
    guard.recorded(detect);
    expect(guard.blocks("core.run_node", read.input)).toBeUndefined();
    // Failing again on the same unshown handle is refused again until something new is shown.
    guard.recorded({ ...read, callId: "read-again" });
    expect(guard.blocks("core.run_node", read.input)?.callId).toBe("read-again");
    for (const resultReason of ["handle_not_issued", "unknown_handle"]) {
      const family = automationStudioLlmEvidenceRepeatGuard();
      family.recorded({ ...read, resultReason });
      expect(family.blocks("core.run_node", read.input)?.handleUnshown, resultReason).toBe(true);
      family.recorded(detect);
      expect(family.blocks("core.run_node", read.input), resultReason).toBeUndefined();
    }
  });

  // A8 launch 7 (t594): a builder's script was refused `web.handle.unknown` with no reason, the detect that minted the handle ran next
  // on the same page, and the identical script, which would now have passed, was refused as a repeat.
  it("lifts a submission refused on an unknown handle, named only in its issues, once a later call shows something new; never one refused on a handle's field", () => {
    const refusal = (codes: string[]) => JSON.stringify({ ok: false, revision: 0, diagnostics: { code: "flow_bootstrap.completion_refused", issues: codes.map((code) => ({ code, path: "flow.line.9" })) }, issueCodes: codes, next: "Look at the page." });
    const submission = call({ callId: "submit-1", toolId: "core.submit_subflow", input: { flow: "part read_titles: read the titles" }, effect: "observe", proposes: true, resultCode: "flow_bootstrap.completion_refused", resultReason: undefined, answer: refusal(["web.handle.unknown", "web.handle.unknown:extractList"]) });
    const detect = call({ callId: "detect", toolId: "web.detect_repeating_structure", input: { target: "t21" }, effect: "observe", proposes: false, effectApplied: false, refused: false, resultCode: "web.structure.detected", resultReason: undefined, answer: "{\"extraction\":\"extraction.1\"}" });
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(submission);
    expect(guard.blocks("core.submit_subflow", submission.input)).toMatchObject({ callId: "submit-1", outcome: "failed", handleUnshown: true });
    guard.recorded(detect);
    expect(guard.blocks("core.submit_subflow", submission.input)).toBeUndefined();
    // Named only inside its issues, with no issueCodes list, it is the same.
    const inIssues = automationStudioLlmEvidenceRepeatGuard();
    inIssues.recorded({ ...submission, answer: JSON.stringify({ ok: false, diagnostics: { issues: [{ code: "web.handle.unknown:target" }] } }) });
    expect(inIssues.blocks("core.submit_subflow", submission.input)?.handleUnshown).toBe(true);
    // A handle that was shown and names an unknown field, or any other refusal, stays refused after the look.
    for (const codes of [["web.handle.unknown_field", "web.handle.unknown_field:extractList.fields.0"], ["web.handle.unidentifiable", "web.handle.unidentifiable:target"]]) {
      const other = automationStudioLlmEvidenceRepeatGuard();
      other.recorded({ ...submission, answer: refusal(codes) });
      expect(other.blocks("core.submit_subflow", submission.input)?.handleUnshown, codes[0]).toBeUndefined();
      other.recorded(detect);
      expect(other.blocks("core.submit_subflow", submission.input)?.callId, codes[0]).toBe("submit-1");
    }
  });

  it("keeps refusing a handle failure when the later look was refused, answered as before, or on another page, and any other failure after a look", () => {
    const read = call({ callId: "read", input: { extractList: { handle: "extraction.4" } }, resultCode: "web.action.rejected.target_unobserved", resultReason: "handle_not_in_packet" });
    const look = call({ callId: "look", toolId: "look", input: {}, effect: "observe", proposes: false, effectApplied: false, refused: false, resultCode: "web.inspect.succeeded", resultReason: undefined, answer: "page" });
    const refusedLook = automationStudioLlmEvidenceRepeatGuard();
    refusedLook.recorded(read);
    refusedLook.recorded({ ...look, refused: true });
    expect(refusedLook.blocks("core.run_node", read.input)?.callId).toBe("read");
    const sameAnswer = automationStudioLlmEvidenceRepeatGuard();
    sameAnswer.recorded(look);
    sameAnswer.recorded(read);
    sameAnswer.recorded({ ...look, callId: "look2" });
    expect(sameAnswer.blocks("core.run_node", read.input)?.callId).toBe("read");
    const elsewhere = automationStudioLlmEvidenceRepeatGuard();
    elsewhere.recorded(read);
    elsewhere.recorded({ ...look, stateBefore: "s2", stateAfter: "s2" });
    expect(elsewhere.blocks("core.run_node", read.input, "s1")?.callId).toBe("read");
    const covered = automationStudioLlmEvidenceRepeatGuard();
    covered.recorded(call());
    covered.recorded(look);
    expect(covered.blocks("core.run_node", call().input)).toEqual({ callId: "c1", outcome: "failed", resultCode: "web.action.rejected.target_covered" });
  });

  it("keys a call that runs the draft on the draft as well, and refuses it once it ran on that draft and page and changed nothing (run-musr9pv3-f4bf6256)", () => {
    let draft = "D1";
    const guard = automationStudioLlmEvidenceRepeatGuard({ draftOf: (toolId) => (toolId === "core.run_flow" ? draft : undefined) });
    guard.seen("s1");
    // The live part run: no page states of its own, nothing lasting applied, passed.
    const part = call({ toolId: "core.run_flow", input: { from: 15, to: 16 }, stateBefore: undefined, stateAfter: undefined, effectApplied: false, refused: false, resultCode: "core.run_flow.ran" });
    expect(guard.blocks("core.run_flow", part.input)).toBeUndefined();
    guard.recorded(part);
    expect(guard.blocks("core.run_flow", part.input)).toEqual({ callId: "c1", outcome: "same_draft", resultCode: "core.run_flow.ran" });
    // Another part, another draft, another page: each is a new call.
    expect(guard.blocks("core.run_flow", { from: 16 })).toBeUndefined();
    expect(guard.blocks("core.run_flow", part.input, "s2")).toBeUndefined();
    draft = "D2";
    expect(guard.blocks("core.run_flow", part.input)).toBeUndefined();
    draft = "D1";
    expect(guard.blocks("core.run_flow", part.input)?.outcome).toBe("same_draft");
    // A part run that left something lasting is not refused, and a call that does not run the draft keys as before.
    const acted = automationStudioLlmEvidenceRepeatGuard({ draftOf: () => "D1" });
    acted.seen("s1");
    acted.recorded({ ...part, effectApplied: true });
    expect(acted.blocks("core.run_flow", part.input)).toBeUndefined();
    guard.recorded(call({ callId: "c9" }));
    draft = "D3";
    expect(guard.blocks("core.run_node", call().input)?.outcome).toBe("failed");
  });

  // Live run `run-mux74k5q-1c3c2127` (lane A round 3, C3): `rerun.12.6` was a done lasting act's rerun sent as the dry
  // run's check (`../../node-tools/rerun-check.ts`), answered `core.replay.present` with nothing run. It was recorded as a
  // failed attempt of its input, and the model's identical plain call on the same page was refused twice.
  it("records no outcome for a rerun sent as a check, but still follows the page and ends a run of looks", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(call({ callId: "look.1", effect: "observe", proposes: false, effectApplied: false, refused: false, stateBefore: "s1", stateAfter: "s1", resultCode: "web.inspect.succeeded" }));
    expect(guard.looks()).toHaveLength(1);
    const check = call({ callId: "rerun.12.6", refused: false, effectApplied: false, resultCode: "core.replay.present", stateBefore: "s1", stateAfter: "s2", checked: true });
    guard.recorded(check);
    expect(guard.state()).toBe("s2");
    expect(guard.looks()).toHaveLength(0);
    expect(guard.blocks("core.run_node", check.input, "s1")).toBeUndefined();
    // Recorded as the call it is not -- an attempt of that input -- the same check is a failure to refuse.
    const attempt = automationStudioLlmEvidenceRepeatGuard();
    attempt.recorded({ ...check, checked: false });
    expect(attempt.blocks("core.run_node", check.input, "s1")?.outcome).toBe("failed");
  });

  it("counts refused repeats in a row by decision", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    expect([guard.refusedAgain(4), guard.refusedAgain(5), guard.refusedAgain(7), guard.refusedAgain(8), guard.refusedAgain(9)]).toEqual([1, 2, 1, 2, 3]);
  });

  // Live run `run-muwaobm2-882cadd9`: one amend_draft's rerun put an identical press back with the same result, on an unchanged draft.
  it("blocks an amend_draft decision whose rerun changed nothing on this same draft, and only there", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.amended({ signature: "A", draft: "d1", changed: true, callId: "rerun.14.3" });
    expect(guard.amendmentBlocks("A", "d1")).toBeUndefined();
    guard.amended({ signature: "A", draft: "d1", changed: false, callId: "rerun.14.4", resultCode: "web.action.succeeded" });
    expect(guard.amendmentBlocks("A", "d1")).toEqual({ callId: "rerun.14.4", outcome: "same_amendment", resultCode: "web.action.succeeded" });
    // Another decision, or the same one on a draft that has changed since, is new.
    expect(guard.amendmentBlocks("B", "d1")).toBeUndefined();
    expect(guard.amendmentBlocks("A", "d2")).toBeUndefined();
    // Nor is it a call: no call key is an amendment's.
    expect(guard.blocks("A", {}, "d1")).toBeUndefined();
    // Changing something lifts it, as an outcome that says to try again later never sets it.
    guard.amended({ signature: "A", draft: "d1", changed: true, callId: "rerun.14.5" });
    expect(guard.amendmentBlocks("A", "d1")).toBeUndefined();
    guard.amended({ signature: "A", draft: "d1", changed: false, callId: "rerun.14.6", resultCode: "web.action.rejected.rate_limited", failure: temporaryFailure, effectApplied: false });
    expect(guard.amendmentBlocks("A", "d1")).toBeUndefined();
  });

  // Lane C round 10 (`run-mv5uu9g1-9d80deea`, 0034-0044): one detection on a stale handle sent four times on one page, each refused
  // `target_unobserved`. Each ran, and each was one more look in a row toward the eight that ended the build (t477).
  it("records a look the domain refused as a failed call there, which neither extends nor ends the run of looks", () => {
    const find = call({ callId: "f1", toolId: "find", input: { query: "next" }, effect: "observe", proposes: false, effectApplied: false, refused: false, resultCode: "web.find.answered", resultReason: undefined, answer: "0 matches" });
    const detect = call({ callId: "d1", toolId: "web.detect_repeating_structure", input: { target: "t230" }, effect: "observe", proposes: false, effectApplied: false, refused: true, resultCode: "web.action.rejected.target_unobserved", resultReason: "page_moved_since_packet", answer: "{\"ok\":false}" });
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(find);
    guard.recorded(detect);
    // The identical refused look on the same page is refused unrun, as any failed call is.
    expect(guard.blocks("web.detect_repeating_structure", { target: "t230" })).toEqual({ callId: "d1", outcome: "failed", resultCode: "web.action.rejected.target_unobserved", resultReason: "page_moved_since_packet" });
    // It looked at nothing: the run of looks is as the find left it, neither longer nor ended.
    expect(guard.looks().map((one) => one.callId)).toEqual(["f1"]);
    guard.recorded({ ...find, callId: "f2", input: { query: "page 2" } });
    expect(guard.looks().map((one) => one.callId)).toEqual(["f1", "f2"]);
    // Another target, or the same one once the page has changed, is a new call.
    expect(guard.blocks("web.detect_repeating_structure", { target: "t901" })).toBeUndefined();
    guard.seen("s2");
    expect(guard.blocks("web.detect_repeating_structure", { target: "t230" })).toBeUndefined();
  });

  it("starts the runs of refused repeats and of looks again once a stall was recovered (t477)", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    guard.recorded(call({ callId: "f1", toolId: "find", input: { query: "a" }, effect: "observe", proposes: false, refused: false, answer: "0 matches" }));
    expect(guard.refusedAgain(4)).toBe(1);
    expect(guard.refusedAgain(5)).toBe(2);
    guard.stallRecovered();
    expect(guard.looks()).toEqual([]);
    // The next refusal, though the decision right after the last, starts a new run.
    expect(guard.refusedAgain(6)).toBe(1);
  });

  it("allows retrying a failed action on the same beforeViewDigest after an intervening step clears a mid-action overlay view change (Company Website Wave 8)", () => {
    const guard = automationStudioLlmEvidenceRepeatGuard();
    // Action starts on s_clean, fails when a mid-action overlay appears (s_with_overlay !== s_clean):
    guard.recorded(call({ callId: "c1", stateBefore: "s_clean", stateAfter: "s_with_overlay", refused: true, effectApplied: false }));
    // Dismissing the overlay restores s_clean:
    guard.recorded(call({ callId: "c2", input: { node: "web.click", parameters: { target: "close_chat" } }, stateBefore: "s_with_overlay", stateAfter: "s_clean", refused: false, effectApplied: true, resultCode: "web.action.succeeded" }));
    // Retrying the original action on s_clean is permitted once the interruption was cleared:
    expect(guard.blocks("core.run_node", call().input, "s_clean")).toBeUndefined();

    // A subsequent stationary failure (s_clean -> s_clean) still blocks repeats normally:
    guard.recorded(call({ callId: "c3", stateBefore: "s_clean", stateAfter: "s_clean", refused: true, effectApplied: false }));
    expect(guard.blocks("core.run_node", call().input, "s_clean")).toMatchObject({ callId: "c3", outcome: "failed" });
  });

  it("stops exempting >= 3 consecutive identical environment.view_not_settled failures on an unchanged view digest (Wikipedia)", () => {
    const viewNotSettled: AutomationStudioFailureRecord = { category: "unexpected_state", code: "environment.view_not_settled", retryable: true, effect: "unacted", transient: true };
    expect(automationStudioLlmEvidenceRetriesLater({ effectApplied: false, failure: viewNotSettled }, { consecutiveUnchangedViewNotSettled: 2 })).toBe(true);
    expect(automationStudioLlmEvidenceRetriesLater({ effectApplied: false, failure: viewNotSettled }, { consecutiveUnchangedViewNotSettled: 3 })).toBe(false);

    const guard = automationStudioLlmEvidenceRepeatGuard();
    const unsettled = (callId: string) => call({ callId, stateBefore: "d_wiki", stateAfter: "d_wiki", refused: true, effectApplied: false, resultCode: "environment.view_not_settled", failure: viewNotSettled });
    guard.recorded(unsettled("c1"));
    expect(guard.blocks("core.run_node", call().input, "d_wiki")).toBeUndefined();
    expect(guard.viewNotSettledStreak?.()).toBe(1);
    guard.recorded(unsettled("c2"));
    expect(guard.blocks("core.run_node", call().input, "d_wiki")).toBeUndefined();
    expect(guard.viewNotSettledStreak?.()).toBe(2);
    guard.recorded(unsettled("c3"));
    expect(guard.viewNotSettledStreak?.()).toBe(3);
    expect(guard.blocks("core.run_node", call().input, "d_wiki")).toMatchObject({ callId: "c3", outcome: "failed", resultCode: "environment.view_not_settled" });

    // A changed view digest resets the streak so transient retries work again on the new view.
    guard.recorded(call({ callId: "c4", stateBefore: "d_wiki", stateAfter: "d_wiki_next", refused: true, effectApplied: false, resultCode: "environment.view_not_settled", failure: viewNotSettled }));
    expect(guard.viewNotSettledStreak?.()).toBe(0);
    guard.recorded(call({ callId: "c5", stateBefore: "d_wiki_next", stateAfter: "d_wiki_next", refused: true, effectApplied: false, resultCode: "environment.view_not_settled", failure: viewNotSettled }));
    expect(guard.viewNotSettledStreak?.()).toBe(1);
    expect(guard.blocks("core.run_node", call().input, "d_wiki_next")).toBeUndefined();
  });
});
