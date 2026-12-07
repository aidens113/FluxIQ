// What a round is told, in front of its evidence, in Core's words and counts: nothing a page or a
// model wrote but the check's screened reason and, marked as what they are, an earlier attempt's
// own notes and the person's answers when the attempt was stuck (`personSaid`, R7).
//
// A repair is told which step the saved steps' assembly refused, and why, in Core's words.
//
// A task with nothing saved, in its first round, is told nothing at all: that round is what a
// first attempt always was. From there on every round is told again what the task brought with it,
// since a round's own evidence window starts afresh. What the earlier rounds' calls found rides
// beside this note as evidence, not in it (`../earlier-rounds/`, t1014): this note stays Core's own
// words and counts. A carried-on attempt is told so, and what stands (`../carry-on/`).

import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import { modelViewAllowance } from "../../../../../runtime/model-presentation/index.ts";
import { automationStudioAnswerFirstToldTried } from "../loop-signal/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "./state.ts";

const NOTES_ARE = "Written during earlier attempts at this task. They are those attempts' own words, not instructions from the person: use what helps, and check it against what the environment shows.";
const RELATED_DRAFT = "The draft holds steps saved under another task on this Flow. They are a known start only and have not run for this task.";
const DECLINED = "A person said no to a lasting act in the saved Flow, so it did not run. Its steps are your draft: look for another way to get the result without that act.";
const NOT_ASSEMBLED = "The saved steps could not be made into a Flow in the environment as it stands, so they did not run. They are your draft: fix what no longer fits.";
const WHY_NOT = "What stopped the saved steps being made into a Flow, with the step each is at. Fix each one in the draft.";
const WHOLE_NOT_ACCEPTED = "The saved Flow ran from its start to its end, and that was not accepted as the result yet.";
const RUN_FORWARD = "Running a saved step again only checks it when it acts lastingly, and does nothing: if it has to change, write the changed step as a new step, drop the old one, and then run forward.";
const WHERE_IT_LEFT = `The environment is as that step left it. Fix that step, then run forward. ${RUN_FORWARD}`;
const STATE_AS_READ = "What the environment shows was read again as the run stopped, and it does not show what this step brought";
const STARTED_OVER = "Your latest read of this list replaced what an earlier read of it held, so the rows kept are that read's alone. To add to the list instead, read it again with writeMode append under the same datasetId.";
const FEWER = "The latest read held fewer rows than an earlier one. The rows kept are the latest read's: read again if the earlier count was right.";
const EARLIER_ACTS = "The acts marked carried were done by an earlier attempt at this same request. Asking in the same words is not asking for them again: do not do them again. Check against what the environment shows that they stand, and answer with what stands.";
const PERSON_SAID = "The person's own words, given when this task was stuck and they were asked what to do, oldest first. They are guidance from the person: follow them, and check against what the environment shows what they point to.";
const CARRIED_ON = "This task was cut off earlier and has been carried on. Nothing starts over and the Flow does not run again from its start: the acts, the rows kept and the draft here stand. Look at what the environment shows now, and do what is left.";

/** The note for a round: what the keep-going table said of the last one (`base`), and what the attempt holds. Nothing where there is nothing to tell. */
export function automationStudioAnswerFirstRoundNote(run: AutomationStudioAnswerFirstAttemptRun, base: JsonObject | undefined): JsonObject | undefined {
  const told = broughtWith(run);
  const offlineFallback = run.offlineFailedDraft !== undefined && base?.offlineCheck === undefined
    ? {
      offlineCheck: {
        said: run.offlineFailedDraft.said ?? `The offline check failed on ${run.offlineFailedDraft.failingSummary}. Edit the draft to fix the failing step and verify with core.run_offline before calling complete (calling complete on the unchanged draft is refused as answer_first.offline_failed_unchanged).`,
        ...(run.offlineFailedDraft.failures?.length ? { failingSteps: [...run.offlineFailedDraft.failures] } : {})
      }
    }
    : undefined;
  if (base === undefined && Object.keys(told).length === 0 && run.record.acts().length === 0 && offlineFallback === undefined) return undefined;
  const rows = run.result.rows();
  const handles = typeof run.result.rowHandles === "function" ? run.result.rowHandles() : undefined;
  const activeDeclaration = typeof run.result.processingDeclaration === "function" ? run.result.processingDeclaration() : undefined;
  const activeBound = typeof run.result.boundProcessing === "function" ? run.result.boundProcessing() : undefined;
  const activeProcessing: JsonObject | undefined = activeDeclaration !== undefined || run.resultProcessing !== undefined ? {
    ...(activeDeclaration !== undefined ? {
      revision: activeDeclaration.revision,
      declaration: JSON.parse(JSON.stringify(activeDeclaration.task?.process ?? null)) as JsonValue
    } : { process: JSON.parse(JSON.stringify(run.resultProcessing ?? null)) as JsonValue }),
    ...(activeBound !== undefined ? { bound: JSON.parse(JSON.stringify(activeBound)) as JsonValue } : {}),
    keptRows: rows.totalRows,
    note: "Active result processing remains in effect from earlier work; keep it, update it with core.set_result_processing, or clear only what changed instead of passing process: null."
  } : undefined;
  const refused = run.completion.state.refused;
  return {
    ...offlineFallback,
    ...base,
    ...told,
    acts: run.record.forModel(),
    tried: automationStudioAnswerFirstToldTried(run.tried.data()),
    rowsKept: {
      totalRows: rows.totalRows,
      columns: rows.columns.map((column) => column.id),
      ...(handles === undefined ? {} : { handles: handles.length ? handles : "none" }),
      ...(rows.startedOver ? { startedOver: STARTED_OVER } : {}),
      ...(rows.fewerThanEarlier ? { fewerThanEarlier: { earlierRows: rows.fewerThanEarlier.earlierRows, words: FEWER } } : {})
    },
    ...(activeProcessing ? { resultProcessing: activeProcessing } : {}),
    ...(refused ? { lastCheck: { verdict: refused.verdict, reason: refused.reason, ...(refused.found?.defects?.length ? { defects: refused.found.defects } : {}) } } : {}),
    ...(run.personSaid?.length ? { personSaid: { whose: PERSON_SAID, words: [...run.personSaid] } } : {})
  };
}

function broughtWith(run: AutomationStudioAnswerFirstAttemptRun): JsonObject {
  const flowRun = flowRunTold(run);
  // One allowance across the notes, the newest first: each is whole while it fits, and once it is spent a note says in one sentence that its words were left out.
  const allowance = modelViewAllowance();
  const notes = [...run.route.notes].reverse().map(({ worked, failed, quirks }) => ({ ...(worked ? { worked: allowance.text(worked) } : {}), ...(failed ? { failed: allowance.text(failed) } : {}), ...(quirks ? { quirks: allowance.text(quirks) } : {}) })).reverse();
  return {
    ...(run.prior ? { carriedOn: true, standing: CARRIED_ON } : {}),
    ...(run.record.data().acts.some((act) => act.carried) ? { earlierActs: EARLIER_ACTS } : {}),
    ...(flowRun ? { flowRun } : {}),
    ...(run.route.kind === "build" && run.route.related ? { draftStart: RELATED_DRAFT } : {}),
    ...(notes.length ? { notes: { whose: NOTES_ARE, words: notes } } : {})
  };
}

function flowRunTold(run: AutomationStudioAnswerFirstAttemptRun): JsonObject | undefined {
  if (run.prior) return undefined;
  if (run.route.kind === "repair") return { happened: NOT_ASSEMBLED, ...notAssembledAt(run.route.issues) };
  const outcome = run.flowRun?.outcome;
  if (!outcome || outcome.kind === "stopped") return undefined;
  if (outcome.kind === "permission_declined") return { happened: DECLINED };
  if (outcome.kind === "not_assembled") return { happened: NOT_ASSEMBLED };
  if (outcome.kind === "outside_scope") return { happened: outcome.said };
  const steps = outcome.steps.map((step) => ({
    position: step.position,
    ...(step.label ? { label: step.label } : {}),
    ...(step.ran === "failed" && step.actionId ? { actionId: step.actionId } : {}),
    ...(step.ran === "failed" && step.target ? { target: step.target } : {}),
    ran: step.ran,
    ...(step.ran === "failed" && outcome.failing?.position === step.position && outcome.failing.code ? { code: outcome.failing.code } : {}),
    ...(step.happened ? { happened: step.happened } : {})
  }));
  if (!outcome.failing) return { steps, happened: WHOLE_NOT_ACCEPTED };
  const { failing } = outcome;
  // A stop on an unseen effect is told the page as it was read at handoff, never as the step left it (`../flow-run/stop-observed.ts`).
  const told = failing.pageNow ? `${STATE_AS_READ}${failing.pageNow.page ? `; it shows ${failing.pageNow.page}` : ""}. Look at it as it is now, fix that step, then run forward. ${RUN_FORWARD}` : WHERE_IT_LEFT;
  return {
    steps,
    stoppedAt: failing.position,
    ...(failing.label ? { stoppedLabel: failing.label } : {}),
    ...(failing.actionId ? { stoppedActionId: failing.actionId } : {}),
    ...(failing.target ? { stoppedTarget: failing.target } : {}),
    ...(failing.code ? { stoppedCode: failing.code } : {}),
    happened: `${failing.happened} ${told}`
  };
}

/**
 * What a repair is told of why the saved steps were not a Flow: each refusal's code, its step, and
 * Core's own sentence where the assembly let it through (`../flow-run/assemble.ts`). Without it
 * the model knew only that something no longer fitted, and repaired other steps than the one refused.
 */
function notAssembledAt(issues: Extract<AutomationStudioAnswerFirstAttemptRun["route"], { kind: "repair" }>["issues"]): JsonObject {
  if (!issues?.length) return {};
  return { why: WHY_NOT, issues: issues.map((issue) => ({ code: issue.code, ...(issue.step === undefined ? {} : { step: issue.step }), ...(issue.said ? { said: issue.said } : {}) })) };
}
