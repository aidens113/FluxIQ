# t1182 repair: the five Core directories made to pass (worker-heavy, 2026-12-08)

## Outcome

Partial. Of the 37 failures (35 on dev, 2 more on t1182), 36 now pass and so does the vacuous `row-url-repeat.test.ts`.
In the final acceptance run the only failure is `attempt-store/tests/store.test.ts` "t1131 finding 16". It times out
at 15 s inside the full parallel group and passes standalone in 1903 ms. No commit in waves 2 to 10 touches the store
or anything it imports. Three causes were in code and are fixed; the remaining failures were tests that asserted
behaviour a later rule or a documented wave replaced, and those tests were updated (table below).

## What changed and why

Tree `C:/Users/osrs_/FluxStuff/fxwork/t1182/!FluxIQ`, branch `task/t1182-wave10-core-fixes`, uncommitted.
Three code fixes; every other change is a test brought to a behaviour that a later user rule or a deliberate,
documented wave replaced. No assertion was weakened, no test skipped, no timeout or count raised.

### Code fixes

1. **A fresh round dropped the task's own data declaration** (wave 3, `99c451d61`, t1168).
   `result-feed/stage.ts` `clear()` reset the declaration to `task: {}`, and `attempt/rounds.ts` calls it at every
   fresh round that holds no rows. That threw away a process the task itself declared (the caller's, or the one it
   kept), so every later completion was refused as undeclared (`answer_first.processing_declaration_missing`) and the
   attempt looped until the script or the purse ran out. Fix: `clear()` goes back to the declaration the attempt
   opened with (the feed's `initial`), dropping only what the model declared or amended since; with no declared
   process it behaves exactly as wave 3 wrote it. Fixed: `stalls.test.ts` x3, `person.test.ts` "asks the person the
   model's own question ..." (was `budget_out`: the purse ran out on refused completions), `later-attempt.test.ts`
   "a fresh round is an exploration ...", `skipped-rows.test.ts` "a model that keeps away from done rows ...".
   `attempt/tests/wave3-loop-recovery.test.ts` (wave 3's own test, no task declaration) still passes.
2. **A repeated readiness refusal ended its round after three completions** (wave 2, `374f028a1`, t1167).
   `completion/check.ts` `unreadyRefuse` returns `[same_evidence, <readiness code>]` for an unchanged unready
   completion, and `attempt/round.ts` `checked()` sent every `same_evidence` into the paid-completion ladder, whose
   second rung ends the round. Fix in `round.ts` only: a repeat refused before any judging (it names its readiness
   code beside `same_evidence`) goes back to the evidence loop under its own code, so the loop's own ladder (t1014)
   steers it in the same round and the model decides; a judged repeat still climbs the paid ladder. `check.ts` is
   unchanged, so wave 2's `refused-again.test.ts` and `processing-repeat.test.ts` still pass. Rule (AGENTS.md, user
   2026-11-24): "THERE SHOULDNT BE ANY ARBITRARY FUCKING CALL LIMIT THAT RANDOMLY JUST RESETS EVERYTHING" ... "No count
   of calls, steps, iterations or steps without progress ends an attempt's round". Fixed: `refused-rows-not-read`
   test 2.
3. **Wave 10 told the model its environment's failure code** (`dfe1d0b79`). `attempt/round-note.ts` `flowRunTold`
   added `code` on a failed step and `stoppedCode`, which carried e.g. `library.list_not_on_page` to the model.
   Reverted those two fields; the step is told in Core's words (`happened`), as `later-attempt.test.ts` "where it
   breaks at a step ..." asserts. `attempt/tests/round-note.test.ts` (wave 10's own) still passes.

### Tests brought to a later rule or a deliberate change

| Test | Breaking commit | Cause | Fix or test update (rule quoted) |
| --- | --- | --- | --- |
| `answer-first/attempt/tests/draft-save.test.ts` (1) | `6ec98dc4e` Settings E8 (2026-12-05) | Step-log folder moved from env `FLUXIQ_LLM_STEP_LOG_DIR` to server setting `server.llmStepLogDir`; test still set the env, so no step log was written | Binds `server.llmStepLogDir` with `bindServerSettings`, restores after. Rule (user, 2026-12-02): "no backwards compatability" ... "no alias for an old environment variable" |
| `answer-first/completion/tests/judge-continues-decider.test.ts` (1) | `6ec98dc4e` | same | same |
| `answer-first/flow-run/tests/row-url-repeat.test.ts` (passing vacuously) | `6ec98dc4e` | same; its step-log reads found nothing and passed | same |
| `repeat-guard/loop-detection/tests/ladder.test.ts` (1) | `6ec98dc4e` | same | same |
| `flow-less/tests/judge-tool-call-answered.test.ts` (5) | `6ec98dc4e` | same | same |
| `flow-less/tests/judge-unreadable.test.ts` (3) | `6ec98dc4e` | same | same |
| `flow-less/tests/judge-unsent.test.ts` (2) | `6ec98dc4e` | same | same |
| `flow-less/tests/default-question.test.ts` (2) | `c868c1db2` wave 8 (t1178) | `question.ts` added the inclusive-eligibility sentence; wave 8 updated `system-prompt-pins.json` but not `__snapshots__/judged-summary.json` | Snapshot now holds the sentence wave 8 wrote. No user rule; see open question 4 |
| `answer-first/completion/tests/notes.test.ts` (1) | `99c451d61` wave 3 | `check(result, options?)` gained `finishWithBest`, so `check.length` is 2 | Asserts 2, with a comment that notes still come only inside the result (the test's point). No user rule replaced it: the arity changed with the loop decision's `finish_with_best` (user, 2026-11-19, the model decides) |
| `answer-first/flow-run/tests/flow-run.test.ts` (4) | `f648dfb4a` wave 5 (t1172) | Each step now carries `actionId` and `target`, and a label-less step is named by them | Expectations include the identity. No user rule names this; the step adds only its action and node id, no page text, in line with (user, 2026-11-30) "the model should ONLY see an id next to each environmental node". See open question 7 |
| `answer-first/tests/latest-read.test.ts` (1) | `153fc1056` (2026-12-05) | Replacement note gained the hint to combine reads with `datasetId` and `writeMode "append"` | Regex expects the hint. No user rule names it; it follows (user, 2026-11-20) "encourage model to grab results for stuff that we may use". See open question 7 |
| `answer-first/tests/endings/tests/person.test.ts` (2, check-only-a-person-can-clear) | `9c97af0e5` wave 4 (t1170) | `decision-context/current-view.ts` keeps an unchanged top view under its earlier `callId`, so the prompt-cache prefix stays stable | Asserts the next request's top view equals the first's and is the unchanged view. Rule (user, 2026-12-04): "make sure that llm prompt caching is actuallly working properly" |
| `environments/evidence/hooks/tests/judged-run.test.ts` (2) | `99c451d61` wave 3 | `judge-evidence/summary.ts` `deduplicateEndWitness` sends the end view once and makes `witnesses.after` `{ sameAs: "endView" }` | Reads the after-view from `endView` and asserts `after` points at it; nothing is missing. Rule (user, 2026-12-04): "$0.25 per task" ... "FIX THE ROOT CAUSES" (cost per decision) |
| `environments/evidence/act-targets/tests/act-targets.test.ts` (1) | `fc55e2698` wave 9 (t1180) | A node that goes and comes back keeps the id Core minted for it | Title and assertion: it comes back under the id it had, and the landed act is still not made again. Rule (user, 2026-11-30): "the core generates a hash id for that element" |
| `environments/evidence/tests/evidence-runtime.test.ts` (1) | `fc55e2698` | same: a returning node is no longer retired, so its id answers `environment.node.not_shown` | Expects `not_shown`; still asserts nothing reaches the client. Same rule |
| `answer-first/attempt-store/tests/store.test.ts` "t1131 finding 16" | none (timing) | 121 saves, each a read and two atomic file writes. Standalone 1903 ms; inside the full five-directory parallel group it ran past 15 s in both the t1182 run and mine. No commit since 2026-12-05 touches the store or its imports | Not changed. Raising the timeout would cap a symptom; see Not verified |
| `stalls.test.ts` (3), `person.test.ts` loop (1), `later-attempt` fresh round (1), `skipped-rows` (1) | `99c451d61` | Code fix 1 | Code fix 1 |
| `refused-rows-not-read.test.ts` test 2 | `374f028a1` | Code fix 2 | Code fix 2 |
| `later-attempt.test.ts` "where it breaks at a step" | `dfe1d0b79` | Code fix 3 | Code fix 3 |

## Commands run and observed results

All from `C:/Users/osrs_/FluxStuff/fxwork/t1182/!FluxIQ`.

1. Acceptance, first pass, with a temporary probe file (since deleted):
   `node C:/Users/osrs_/FluxStuff/fxwork/.heavy-slots/heavy-slot.mjs run t1182-repair-accept -- pnpm --filter fluxiq exec node ../../scripts/vitest-groups.mjs --groups=parallel,real-sql src/framework/automation-service/service/answer-first src/runtime/environment-nodes/identity src/runtime/llm/repeat-guard src/runtime/result-verification/flow-less src/framework/environments/evidence`
   -> parallel: `Test Files 2 failed | 276 passed (278)`, `Tests 1 failed | 1950 passed (1951)`. The two failures
   were `store.test.ts` (timeout) and the probe, which the real-SQL guard refused for having no group marker.
   real-sql: `Test Files 85 passed (85)`, `Tests 527 passed (527)`. The gate label `t1182-repair` was already taken
   by a queued ticket, so this run used `t1182-repair-accept`; it is the same gate.
2. Standalone: `node .../heavy-slot.mjs run t1182-repair -- pnpm --filter fluxiq exec vitest run src/framework/automation-service/service/answer-first/attempt-store/tests/store.test.ts`
   -> `Test Files 1 passed (1)`, `Tests 8 passed (8)`, and "t1131 finding 16" took 1903 ms.
3. Acceptance, final pass, after the probe was deleted, the same command as 1
   -> parallel: `Test Files 1 failed | 276 passed (277)`, `Tests 1 failed | 1947 passed (1948)`. The one failure is
   `store.test.ts` "t1131 finding 16": `Error: Test timed out in 15000ms.` (file 15906 ms; `locator.test.ts` in the
   same group took 275507 ms). real-sql: `Test Files 85 passed (85)`, `Tests 527 passed (527)`.
   `[vitest-groups] failed: parallel`.
4. `node C:/Users/osrs_/FluxStuff/!FluxIQ/scripts/typecheck-changed.mjs --cwd .`
   -> `typecheck-changed: 42 file(s) in 1 project(s), 0 error(s), 35.8 s`.
5. `node scripts/structure-audit.mjs`
   -> `structure-audit: passed (479 warning(s), 1134 baselined).` No warning names `stage.ts`, `round.ts` or
   `round-note.ts`.
6. A first single-file run of the 21 failing files was refused at start: `This vitest run selects test files of both
   groups (real-SQL and the rest) with no group`. It ran nothing; the acceptance runs above replace it.

## Not verified

- `store.test.ts` "t1131 finding 16" under full load. It passes alone (1.9 s); it does 121 sequential saves, each a
  file read plus two atomic writes (the attempts file and the locator). It was not changed: raising its timeout would
  cap a symptom, and making the store's per-save work cheaper is a persistence design change outside this brief.
- No live, paid or browser run. No package typecheck and no full suite, as the brief says.
- Tests outside the five directories that import the changed code: `attempt/round.ts`, `result-feed/stage.ts` and
  `attempt/round-note.ts`. In particular `src/framework/environments/offline/**` and `fluxnode/**` consumers did not run.
- The wave 2 live case that `unreadyRefuse` was written for (repeated unready completions spinning) was not
  re-run. Code fix 2 still steers such repeats, through the evidence loop's own ladder (t1014), and does not end
  them with a count.

## Open questions or contradictions found

1. **`finish_with_best` refused ends the task as `budget_out`** (wave 3, `99c451d61`). `attempt/round.ts` `checked()`
   sets `finishWithBestEnded`, and `runtime/answer-first/keep-going/next.ts` maps that round end to
   `{ kind: "budget_out", why: "finish_with_best" }` with the purse not spent. That is a new way for a task to end
   without its result, against the hard rule (user, 2026-11-03): "it NEEDS to keep retrying until final result
   achieved or budget out" and "A lane must not add a new way for a task to end in failure". The mapping is in
   `runtime/answer-first/`, outside this brief, and no test in the five directories fails on it, so it is not changed.
   `loop-decision/ask.ts` still tells the model the opposite: "if it is not accepted, the repeat stays refused and you
   work on what the check named".
2. **Wave 6 `markOfflineProofFailed`** (`attempt/run-attempt.ts`) turns an achieved attempt into `budget_out` when the
   final offline proof fails, while `offline-engine/after-draft.ts` says "A repair turn never takes back the result".
   Its test (`environments/offline/tests/engine-in-fluxnode-runs.test.ts`) is outside these directories. Same hard rule.
3. **E8 left the old variable in other tests.** Tests outside the five directories still set
   `FLUXIQ_LLM_STEP_LOG_DIR` (for example step-timing, secret-inputs and the Anthropic provider tests); they write no
   step log and may pass vacuously, as `row-url-repeat.test.ts` did.
4. **The wave 8 judge sentence** ("Treat inclusive eligibility clauses such as 'items that also offer X count; Y-only
   do not' ...") reads close to one task's wording. AGENTS.md: "Model guidance never teaches to the test". Worth a look
   by whoever owns the judge's question.
5. **`docs/architecture/environments.md`, "Retirement"** still says a node that went is retired for the rest of the run
   and refused as gone; wave 9 keeps its id when it returns. Outside this brief's paths.
6. The full-group timing of `store.test.ts` (Not verified) will recur in any full run under load until the
   store's per-save cost is looked at; it is not a wave regression.
7. **Four test updates rest on a deliberate change, not a user rule that replaced the assertion** (the brief's
   test-update criterion): `notes.test.ts` (arity), `flow-run.test.ts` (step identity), `latest-read.test.ts` (hint),
   `default-question.test.ts` (snapshot). Each wave changed the behaviour on purpose and updated its own pins but not
   these consumers; reverting the code would undo those waves' fixes. The lead should confirm or reject them.

## Return contract

```text
Outcome: Partial
Changed: packages/fluxiq/src/framework/automation-service/service/answer-first/{result-feed/stage.ts, attempt/round.ts, attempt/round-note.ts} (code); 15 test files and 1 snapshot (table above)
Validation: acceptance (vitest-groups, five directories, via heavy gate) -> real-sql 85/85 files, 527/527 tests; parallel 276/277 files, 1947/1948 tests (store.test.ts "t1131 finding 16" timed out at 15 s; 1903 ms standalone); typecheck-changed 0 errors (42 files); structure-audit passed
Not verified: store.test.ts under full load; consumers outside the five directories; no live or paid run
Report: docs/working/language-driven-flow-loop-plan/reports/t1182-wave10-core-fixes.md
Notes: wave 3 fresh-round clear dropped the task's own data declaration (fixed); wave 2 unready repeats ended rounds by count (fixed); wave 10 leaked environment codes to the model (reverted)
```

---

# Follow-up unit (same branch, 2026-12-08): items 1-6 from the coordinator

## Outcome

Done, with three contract-bound limits described under item 2 and one pre-existing failure left (`wave3-cache-and-judge`, see the open questions).

- All six items are done.
- On the way I fixed two further causes: the offline repair stopped after a `core.run_offline replace` without checking again, and four attempt-store tests were refused for their file envelope instead of their field.
- Each changed test file, and the tests in the directory of each changed source, passed through the gate, except the one pre-existing failure above.

## What changed and why

### 1. A refused `finish_with_best` goes on, never `budget_out` with money left

- `answer-first/attempt/round.ts`: `checked()` no longer ends the round when the check refuses a `finish_with_best`. The refusal falls through to the ordinary refused-completion path, so the repeat stays refused and the model works on what the check named, as the decision's own text says (`runtime/llm/loop-decision/ask.ts`). The round-start reset and the `finish_with_best` round end are gone.
- `answer-first/attempt/state.ts`: removed `finishWithBestEnded` and `finishWithBestReason`.
- `answer-first/attempt/ending.ts`: `budget_out` always reads as the missing budget, because nothing else produces it now.
- `runtime/answer-first/keep-going/{next.ts,next-step.ts,round-end.ts}`: removed the `finish_with_best` round end and its `budget_out` mapping (`why` is now `"purse" | "empty_balance"`).
- New test in `attempt/tests/wave3-loop-recovery.test.ts`:
  - The check refuses a `finish_with_best` (judged no).
  - The next decision comes in the same round, with the check's no in front of it.
  - The model reads the loan that was missing and completes.
  - The attempt ends `achieved` with rows confirmed. Both completions were judged, and there was no fresh round ("Carrying on").
  - The first draft completed again on the same evidence. The refused-repeat rule (`completion/refused-words.ts`) refuses that unjudged, so the test's model now reads something new first.
- Wave 3's own test ("ends cleanly when finish_with_best is chosen") still passes unchanged.

### 2. A failed offline proof is a failure named for its cause

- New `answer-first/offline-engine/proof-failed.ts`: `AutomationStudioAnswerFirstOfflineProofFailed`, code `answer_first.offline_proof_failed`, exported from the barrel together with `automationStudioAnswerFirstOfflineActivity`.
- `offline-engine/activity.ts`: a note row may carry its own `title`.
- `attempt/run-attempt.ts`, for an attempt that got its result (`achieved` or `taken_unverified`) whose Flow then failed its final offline check with nothing left to repair it:
  - The attempt's answer is stored first, with its result kept.
  - The offline activity then emits, last, a failed note with the plain words below. FluxNode runs read that note as the cause (`fluxnode/offline/offline-rows.ts`).
  - The run then throws through the existing `flow_bootstrap.offline_engine_failed` channel, with the inner error carrying the code above.
  - The run therefore ends `failed`, `endingCode: "offline_engine_failed"`, with this `endingCause`: "The Flow failed its offline check on 1 of the 2 recordings kept for it, and it could not be repaired in this run, so the run failed. The result it found is kept with it, but the Flow cannot be trusted to run on its own until it passes." The recording count is said as "the one recording", "all N" or "M of the N".
  - `markOfflineProofFailed` (which turned the result into `budget_out`) is gone.
- A recording of the Flow's own that the engine refused (`refusedRecording`, Wave 7) is kept as a part, never a whole way. Its run already failed through the engine-failed path. The recording is now told the attempt's status as it stood while running, not `achieved`.
- Root cause found on the way: the repair callback in `run-attempt.ts` compared the draft against `run.offlineFailedDraft?.signature ?? draftBefore`. A `core.run_offline replace` (and a passing check of the turn's own) clears `offlineFailedDraft` to say that what the check runs on changed (`offline-engine/tool-call.ts`). The fallback then compared the unchanged draft against itself and stopped the repair as "no change", keeping the failed verdict from before the replace. It now checks again whenever `offlineFailedDraft` was cleared. The fallback came in with the wave 10 checkpoint `dfe1d0b79`. This is why "deletes a recording a redesign replaced" ended with `verdict: failed, passed 1, failed 1`.
- Tests:
  - New, in `framework/environments/offline/tests/engine-in-fluxnode-runs.test.ts` (outside my original paths; it asserts this ending): "fails named for its offline check, with money left, when no repair makes the Flow pass it".
  - Wave 6 MDN test: see the conflict below.
  - Wave 7 YouTube test (`offline-engine/tests/engine-failure.test.ts`): updated, see the conflict below.

Conflict cases (described rather than guessed, as asked):

1. **The purse is spent and the proof failed** (Wave 6 MDN, budget $0.007). The rounds themselves ended `budget_out`: the purse ran out before the result was confirmed (verdict `unverified`), and the offline check, which costs nothing, then failed. The failure rule (2026-11-30) and the budget rule (2026-11-03) both apply. The code keeps `budget_out`, because the purse really ran out first and that is the one ending a spent purse gives. The failed check stays on the run's offline block (`verdict: failed`). A failed offline ending applies only when the rounds reached the result, so a proof failure never shows as `budget_out` while money is left. The test is renamed and asserts this.
2. **The attempt row's status.** Attempt statuses (`AUTOMATION_STUDIO_TASK_ATTEMPT_STATUSES`, contracts) are working, waiting_for_person, achieved, budget_out and stopped_by_person. There is no failed. The run is `failed` with its cause, but the stored attempt row can only say `achieved` (true of the result it got and keeps) or `budget_out` (false while money is left). I chose `achieved`, for both the failed proof and the refused recording. The Flow stays unproven: `provenWhole` needs a saved Flow's run judged yes (`completion/whole-run.ts`), and the saved state carries `simulation: "failed"`. The Wave 7 test's `not.toBe("achieved")` is updated with this reason. A distinct attempt status would need a contracts change (`failed` in the attempt statuses), which I may not touch.
3. **Its own run ending code.** `FLUXNODE_RUN_ENDING_CODES` (contracts) and `fluxnode/run-fluxnode.ts` are not mine, so the run's `endingCode` stays `offline_engine_failed`. The distinct code `answer_first.offline_proof_failed` is on the inner error, and the plain words are the run's `endingCause`. A separate run ending code (for example `offline_proof_failed`) needs those two files.

### 3. Tests that set `FLUXIQ_LLM_STEP_LOG_DIR` bind `server.llmStepLogDir`

`runtime/llm/step-log/directory.ts` has ignored the variable since E8, so every test below ran with the step log off. Tests that assert only absence passed vacuously. Each now binds `bindServerSettings({ values: { ...before.values, "server.llmStepLogDir": dir }, from })` and restores the earlier layer:

- `engine/automation/step-loop/tests/step-timing.test.ts`
- `runtime/llm/anthropic/tests/{unreadable-reply-logged,judge-own-request-pages,judge-continuation,panel-command-climb,strict-grammar-refusal}.test.ts`
- `runtime/llm/deepseek/tests/stalled-refusal.test.ts`
- `runtime/llm/node-tools/tests/replay-span-step-log.test.ts`
- `runtime/llm/provider-retry/tests/stalled-provider.test.ts`
- `runtime/llm/decision-handlers/tests/amendment-told.test.ts`
- `runtime/llm/evidence-progress/tests/decision-dump.test.ts`
- `runtime/llm/role-routing/ladder/tests/state.test.ts`
- `runtime/answer-first/act-record/tests/acts-with-no-row.test.ts`
- `runtime/flow-authoring/bootstrap/authoring/tests/instruction-record-columns.test.ts`
- `framework/automation-service/service/fluxnode/tests/{secret-inputs,secret-invariant}.test.ts`
- `framework/automation-service/service/tests/creation-spend-itemised.test.ts`
- `server/fluxnode-api/tests/sdk-restart-secret-inputs.test.ts`

Where a test claimed something of the log without proving the log was written, it now checks that:

- `secret-invariant`: at least one `NNNN-tool-` step was written.
- `unreadable-reply-logged`: the log is not empty before checking that the key is absent.
- `decision-dump`: one tool step for the getter case, and all three for the actionability case. Its step log is bound per test, because the first test asserts the wrapper is off with no setting.
- `ladder/state`: `automationStudioLlmStepLogDirectory()` equals the folder during the call.
- `creation-spend-itemised`: its scopes take effect only with the log on, so its per-phase totals now really test them.

`step-log/tests/directory.test.ts` still sets the old variable on purpose, to prove it is ignored. Stale comments in `runtime/llm/{index.ts,step-log/index.ts,evidence-progress/progress-trace.ts}` now name the setting. `runtime/flow-authoring/bootstrap/creation-spend/phase-of.ts:10` still names the old variable in a comment. It is outside my paths.

### 4. The judge sentence on inclusive eligibility clauses is removed

- Removed from `runtime/result-verification/flow-less/question.ts`, from `runtime/llm/diagnosis-instructions.ts` (the same sentence in the result-trail calibration), from `runtime/llm/deepseek/tests/system-prompt-pins.json` (2 pins) and from `flow-less/tests/__snapshots__/judged-summary.json`.
- `flow-less/tests/judge.test.ts` pinned it (wave 8). Its re-ask checks stay, and it now asserts the question holds no "also offer".
- Motivation: wave 8, `c868c1db2` (t1178, report `docs/working/language-driven-flow-loop-plan/reports/t1178-wave8-core-fixes.md`, section 3 "Auction Marketplace P0/P1 ... Inclusive Clauses"). The report names no run id. The sentence mirrors the realistic task family auction-marketplace kestrel auctions, whose reworded instructions say an auction "that also offers Buy it now" still counts (extension repo `docs/working/breadth-forty-tasks-plan/reports/audit-auction-marketplace.md`: `auction-marketplace-watch-endings` and the `kestrel-auctions` instructions it shares wording with). The task's wording, or its oracle, should carry that clause, not the judge.

### 5. Node retirement docs

`docs/architecture/environments.md`, "Retirement" now describes wave 9 (`fc55e2698`, t1180):

- A gone node's id is retired only while the node is away, and a call naming it is refused `environment.node.gone`.
- A node that comes back with the same key and nothing that tells it apart gets its id back, because ids are minted from the key, so a revisited screen shows the same ids.
- A retired id is never given to a node told apart from its holder, or to one with another key.
- Shortening is scoped to the current view's ids and those blocked retired ids.
- After a host restart, ids given before it whose nodes were not in the last view stay blocked whole.

Checked against `runtime/environment-nodes/identity/ids/ids.ts`, `framework/environments/evidence/run-views/ids.ts` and `runtime/environment-nodes/view/session.ts`.

### 6. Why `store.test` "t1131 finding 16" took 15 s under group load

Measured with a temporary probe (deleted), alone through the gate:

- The 121 saves took 3328 ms of wall time but only 1719 ms of CPU (1063 ms user, 656 ms system).
- `ProgramJsonStore` read: 242 calls, 1313 ms. `ProgramJsonStore` write: 242 calls, 1792 ms.
- That is 4 disk round trips per save, one after another: the attempts file read and written (temp file plus atomic rename), and the locator file read and written.
- Each save waits on its disk work in series, so a loaded machine (other workers' disk I/O, scanning of each new temp file, any `EPERM` rename retries with real delays in `renameWithWindowsRetry`) stretched 484 round trips past 15 s.
- No timer or busy wait is in the store.

The fix is in the test: the file the 120 saves would leave (the attempt that can be carried on, plus 119 ended ones) is written once in the store's own envelope, and one real save over it is the 120th. Retention runs at every save over whatever the file holds, and strict reading still goes through `readStored`, so the assertions are unchanged. The test is now four disk round trips.

On the way I found that the four other raw file writes in that test (`provenWhole: "yes"`, the unknown replay deviation, `status: "failed"`, `fluxNodeRunId: 42`) wrote no storage envelope. Each "unreadable" check therefore passed because of the envelope, not because of the field it named. They now use the same `writeAttempts` helper, so each is refused for its own field.

## Commands run and observed results

All vitest runs went through `node C:/Users/osrs_/FluxStuff/fxwork/.heavy-slots/heavy-slot.mjs run <label> -- ...` from the tree root.

- `t1182-fu-main` (`node ../../scripts/vitest-groups.mjs ...`): did not start. `Error: Cannot find module 'c:\Users\osrs_\scripts\vitest-groups.mjs'`, because the gate runs from the home folder. Rerun as `pnpm --filter fluxiq exec node ../../scripts/vitest-groups.mjs --groups=parallel,real-sql <paths>`.
- `t1182-fu-probe` (`npx vitest run` of the temporary probe and `store.test.ts`): 2 files and 9 tests passed. Probe: `{"wall":3328,"cpuMs":1719,"userMs":1063,"systemMs":656,"store":{"read":967,"read#":121,"write":981,"write#":121,"noteAttempt":1346,"noteAttempt#":121},"programJsonStore":{"read":1313,"read#":242,"write":1792,"write#":242}}`. "t1131 finding 16" took 3165 ms beside it.
- `t1182-fu-main2`, the changed test files plus the directories of changed sources (`answer-first/attempt/tests`, `offline-engine/tests`, `attempt-store/tests`, `runtime/answer-first/keep-going/tests`, `runtime/llm/{anthropic,deepseek,evidence-progress,role-routing/ladder,step-log}/tests`, `runtime/llm/tests`, `result-verification/flow-less/tests`, and each migrated step-log test file):
  - Parallel: `Test Files 3 failed | 154 passed (157)`, `Tests 3 failed | 1446 passed (1449)`.
    - `context-window.test.ts:364`: expected `call.29`, received `call.0`.
    - `judge.test.ts:506`: the item 4 pin.
    - `wave3-cache-and-judge.test.ts:368`: `expected undefined to deeply equal { type: 'ephemeral' }`.
  - Real-sql: `Test Files 3 failed | 19 passed (22)`, `Tests 4 failed | 69 passed (73)`.
    - The new wave3 test: `scriptRanOut` was true.
    - Wave 7 YouTube: `expected 'achieved' not to be 'achieved'`.
    - The redesign test: `offline: verdict failed, passed 1, failed 1`, status `failed`.
    - Wave 6 MDN: status `budget_out`.
- Fixes after that run:
  - The replace re-check in `run-attempt.ts`.
  - The new test for a failed proof with money left.
  - MDN and Wave 7 as described under item 2.
  - The `judge.test` pin.
  - `context-window`: the view keeps the id of the call that first showed it, since wave 4 `9c97af0e5` (t1170), for prompt caching. The test is updated and quotes the user's caching rule of 2026-12-04.
  - The wave3 test reads the next part of the list.
- `t1182-fu-rerun`, the five files that had failed plus `attempt/tests`, `offline-engine/tests` and the store test:
  - Parallel: `Test Files 27 passed (27)`, `Tests 230 passed (230)`. `store.test.ts (8 tests) 2227ms`.
  - Real-sql: `Test Files 1 failed | 16 passed (17)`, `Tests 1 failed | 64 passed (65)`. The only failure was the new wave3 test, `scriptRanOut` true again.
  - `engine-in-fluxnode-runs.test.ts` passed all of its tests, including the new failed-proof test and the redesign test.
- `t1182-fu-dbg` (temporary log line, since removed): the second read was refused unrun, `llm_evidence_loop.repeat_refused`, `changed_nothing`, being the same call as the first. The test now reads `{ page: 2 }`.
- `t1182-fu-w3` (`--groups=real-sql` on `wave3-loop-recovery.test.ts`): `Test Files 1 passed (1)`, `Tests 4 passed (4)`.
- `node C:/Users/osrs_/FluxStuff/!FluxIQ/scripts/typecheck-changed.mjs --cwd .`, last run: `typecheck-changed: 39 file(s) in 1 project(s), 0 error(s), 21.4 s`.
- `node scripts/structure-audit.mjs`, last run: `structure-audit: passed (479 warning(s), 1134 baselined).` An earlier run failed only on the temporary probe's statement packing; the probe is deleted.

## Not verified

- `wave3-cache-and-judge.test.ts` still fails. It was not changed (see the open questions).
- No live or paid run. Every new ending was proven only on the scripted kiosk and library lanes.
- The chat client's display of a run that failed its offline proof with the attempt row `achieved` (the extension's attempt card). Not looked at.
- The store test's time under full group load was not re-measured. The rerun ran it beside 26 other files in about 2.2 s for its 8 tests. The cause is measured, but the 15 s case was not reproduced.
- Directory test sets I did not run for comment-only source changes outside the brief's checks: `runtime/llm/step-log/index.ts` was covered by `step-log/tests`, `progress-trace.ts` by `evidence-progress/tests`, and `index.ts` by `runtime/llm/tests`.

## Open questions or contradictions found

1. **`wave3-cache-and-judge` fails on its cache marker.** "keeps the cached judge block byte-identical across citationsNotMatched retries" expects `cache_control: { type: "ephemeral" }` on the judge block. Wave 8 (`c868c1db2`) removed it from `runtime/models/providers/anthropic/continuation.ts` as a one-shot block. A citationsNotMatched retry re-sends that block, so it is not one-shot there, and the user asked on 2026-12-04 that caching actually work. The file is outside my paths. Either wave 8's removal or the test is wrong, and the call is the lead's.
2. **A run ending code and an attempt status for a failed proof.** Only contracts can add these: `offline_proof_failed` in `FLUXNODE_RUN_ENDING_CODES`, read in `fluxnode/run-fluxnode.ts`, and `failed` in the attempt statuses. Until then the run is `failed` with `offline_engine_failed`, its own words and the inner code, and the attempt row says `achieved`.
3. **The locator's own "t1131 finding 16" test took 223,803 ms in `t1182-fu-main2` and still passed with its 120 s timeout.** It notes 10,020 attempts and threads in memory. Each note clones the whole index twice (`structuredClone`, up to 5,000 attempts and 5,000 threads), so the work grows with the square of the count. The in-memory store answers only through microtasks, so the timeout timer never gets a turn until the loop ends. In file mode the same note rewrites the whole index file of up to 5,000 entries for every attempt saved. I did not change it, because it is outside the six items, but it is a real cost on every save and a test that cannot time out.
4. `runtime/flow-authoring/bootstrap/creation-spend/phase-of.ts:10` still names `FLUXIQ_LLM_STEP_LOG_DIR` in a comment. It is outside my paths.

## Return contract (follow-up unit)

```text
Outcome: Done
Changed: packages/fluxiq/src/framework/automation-service/service/answer-first/{attempt/{round,state,ending,run-attempt}.ts, attempt/tests/wave3-loop-recovery.test.ts, offline-engine/{proof-failed,activity,index}.ts, offline-engine/tests/engine-failure.test.ts, attempt-store/tests/store.test.ts}; packages/fluxiq/src/runtime/answer-first/keep-going/{next,next-step,round-end}.ts; packages/fluxiq/src/framework/environments/offline/tests/engine-in-fluxnode-runs.test.ts; packages/fluxiq/src/runtime/result-verification/flow-less/{question.ts, tests/judge.test.ts, tests/__snapshots__/judged-summary.json}; packages/fluxiq/src/runtime/llm/{diagnosis-instructions.ts, index.ts, step-log/index.ts, evidence-progress/progress-trace.ts, deepseek/tests/system-prompt-pins.json, tests/context-window.test.ts}; 18 step-log test files (item 3 list); docs/architecture/environments.md
Validation: gated vitest (t1182-fu-main2, t1182-fu-rerun, t1182-fu-w3) -> every changed or affected file passes except the pre-existing wave3-cache-and-judge; typecheck-changed -> 39 files, 0 errors; structure-audit -> passed (479 warnings, 1134 baselined)
Not verified: live/paid behaviour; chat card display of an achieved attempt whose run failed its offline proof; the store test under full group load (cause measured, 15 s case not reproduced)
Report: docs/working/language-driven-flow-loop-plan/reports/t1182-wave10-core-fixes.md
Notes: run endingCode stays offline_engine_failed and the attempt row stays achieved until contracts add codes; wave3-cache-and-judge conflicts with wave 8's cache_control removal (not my paths); the locator's finding-16 test is quadratic and passes at 224 s because microtask-only awaits starve its timeout.
```
