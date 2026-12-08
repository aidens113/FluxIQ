// Barrel for the step log: every model exchange and every tool call of a run
// written as its own folder, when the server setting `server.llmStepLogDir`
// names an absolute directory (`directory.ts`), so a person can see exactly
// what the model was sent, what it answered and what Core made of it.
//
// The folder contract, which the Lab reads (`packages/test-runner` in the web
// extension repository):
//
// - One folder per step, `NNNN-<kind>`, numbered when the step starts and
//   continuing from the highest number already in the directory.
// - Model kinds: `decide`, `judge`, `diagnose`, `repair`, `bootstrap`, `chat`,
//   else the task kind in kebab case. A model folder holds `request.json` (the
//   exact body sent), `request.txt`, `response.json` (the exact reply, absent
//   when none arrived), `response.txt`, `decision.json` and `meta.json`.
// - Tool folders `NNNN-tool-<toolId>`, and `NNNN-test-<toolId>` for a Flow
//   test's replay, hold `call.json`, `result.json`, `page.txt` when the result
//   carries a page view, and `meta.json`. A replay's row (`item` in the call) and
//   output values (`outputs` in `meta.json`) are written as field names only.
//   Where the call's own work timed its parts (`span.ts`), `meta.json` carries
//   `spans`: each `{ name, at, ms, detail? }`, `at` milliseconds after the step
//   began, named in the domain's closed words and never page text.
// - Answer folders `NNNN-answer-amend_draft`, `NNNN-answer-unusable` for a
//   decision Core refused (no decision shape, a refused completion, a call not
//   offered), and `NNNN-answer-<toolId>` for a call refused unrun as a repeat
//   or answered from memory, hold `result.json` -- Core's answer: `applied`,
//   `partly_applied`, `refused` or `ignored`, with each reason, the steps a
//   refusal listed (`steps`) and the entries Core showed the model about it
//   (`feedback`) -- and `meta.json` (kind `answer`). They carry no provider and
//   cost nothing.
// - Reset folders `NNNN-reset` time the site reset a trial makes before it acts
//   (`reset-step.ts`): `meta.json` alone, kind `reset`, its `stage`
//   (`start_hook` or `site_check`), `trialToolId` and `outcome` code; nothing
//   the reset saw. The Lab reads them as reset time inside a trial's window.
// - Offline-trial folders `NNNN-offline` record a build's test call first checked
//   against a recorded run instead of the site (`offline-trial-step.ts`):
//   `meta.json` alone, kind `offline_trial`, `trialToolId`, `outcome` (`kept_no`,
//   `kept_failed`, `passed`, `gap`, `inconclusive`, `not_tried` or
//   `refused:<code>`), `gapStep`, `gap` (why it stopped, by code and field path)
//   and the operation counts; never trace content,
//   ids, page data or typed values.
// - Flow folders `NNNN-flow-<definitionId>` time one pass of a Flow run over one
//   node, which no tool call wraps (`flow-step.ts`): `meta.json` alone, kind `flow`,
//   `toolId` the definition, `nodeId`, `status`, `resultCode` and `spans`.
// - Note folders `NNNN-note` hold `meta.json` alone, kind `note`: one plain line (`line`) about
//   something that happened, never page text (`note-step.ts`).
// - `meta.json` is written last: a folder with it is complete. Every kind's
//   carries `role` and `briefId`: the project agent that made the step
//   (`automationStudioLlmStepLogScope.agent`), `null` outside every agent.
// - `index.md` in the directory lists every completed step, with `Role` and
//   `Brief` columns after `Kind` once any agent has written a step there.
//
// No header is ever written and the resolved credential is never handed to the
// step log; every text is still screened for credential shapes. Every write is
// best-effort: a step log that cannot write never changes or fails a call.
export * from "./answer-step.ts";
export * from "./checkpoint.ts";
export * from "./directory.ts";
export * from "./event-step.ts";
export * from "./flow-step.ts";
export * from "./model-step.ts";
export * from "./note-step.ts";
export * from "./page-reader.ts";
export * from "./reset-step.ts";
export * from "./scope.ts";
export * from "./screen.ts";
export * from "./span.ts";
export * from "./tool-step.ts";
