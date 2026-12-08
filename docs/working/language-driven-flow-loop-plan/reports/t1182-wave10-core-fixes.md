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
