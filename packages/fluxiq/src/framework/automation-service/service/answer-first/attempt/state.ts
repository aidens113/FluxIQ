// What one attempt holds from its opening to its ending, across every round: the records that
// must survive a fresh start (the act record, the rows, what was tried, the draft) and the
// counts its row reports. A round is thrown away; this is not.

import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioResultTrailStep } from "../../../../../runtime/result-verification/index.ts";
import type { AutomationStudioTaskAttemptLoopsCaught, AutomationStudioTaskAttemptPath, AutomationStudioTaskAttemptSimulation } from "@fluxiq/contracts/automation";
import type { AutomationStudioInputUseObservation } from "../../../../../engine/automation/input-use/index.ts";
import type { AutomationStudioAttemptActRecord, AutomationStudioAttemptActRecordData } from "../../../../../runtime/answer-first/act-record/index.ts";
import type { AutomationStudioFlowDraftResultProcessing, AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioFlowBootstrapActionPermissions } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioHarnessOptionLoopBinding } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioAnswerFirstAttemptStore } from "../attempt-store/index.ts";
import type { AutomationStudioAnswerFirstAttemptPrior } from "../carry-on/index.ts";
import type { AutomationRuntimeClients } from "../client-wait/index.ts";
import type { AutomationStudioAnswerFirstCompletionCheck } from "../completion/index.ts";
import type { AutomationStudioAnswerFirstFlowRunOutcome } from "../flow-run/index.ts";
import type { AutomationStudioAnswerFirstStuck } from "../loop-signal/index.ts";
import type { AutomationStudioAnswerFirstResultFeed } from "../result-feed/index.ts";
import type { AutomationStudioAnswerFirstRoute } from "../route/index.ts";
import type { AutomationStudioAnswerFirstRowSink, AutomationStudioAnswerFirstSession } from "../rows/index.ts";
import type { AutomationStudioAnswerFirstAttemptProvenance, AutomationStudioAnswerFirstTaskMemoryStore } from "../task-memory/index.ts";
import type { AutomationStudioAnswerFirstWitnesses } from "../witnesses/index.ts";
import type { AutomationStudioAnswerFirstAttemptInput } from "./contracts.ts";
import type { AutomationStudioLlmModelPacing } from "../../../../../runtime/models/retry/index.ts";
import type { AutomationStudioLlmLoopAttemptRecord } from "../../../../../runtime/llm/repeat-guard/index.ts";
import type { AutomationStudioAnswerFirstAskedRepeats } from "../../../../../runtime/answer-first/asked-count/index.ts";
import type { AutomationStudioRunControlGate } from "../../../../../runtime/automation-host/index.ts";
import type { AutomationStudioAnswerFirstAttemptPorts } from "./ports.ts";

export type AutomationStudioAnswerFirstAttemptRun = {
  input: AutomationStudioAnswerFirstAttemptInput;
  ports: AutomationStudioAnswerFirstAttemptPorts;
  store: AutomationStudioAnswerFirstAttemptStore;
  /** What the task keeps across its attempts, wherever they lived. */
  memory: AutomationStudioAnswerFirstTaskMemoryStore;
  taskId: string;
  /** Where this attempt started from, and the notes it brought. */
  route: AutomationStudioAnswerFirstRoute;
  startedFrom?: AutomationStudioAnswerFirstAttemptProvenance["startedFrom"];
  /** The steps it started its draft from. */
  startedWith: readonly AutomationStudioFlowDraftStep[];
  /** How it is going at the task, as its row says. Settled at the ending (`./path.ts`). */
  path: AutomationStudioTaskAttemptPath;
  /**
   * The saved Flow's run, where one was tried: what came of it, whether anything really went out, what the judge said of
   * a whole run, and the run's graph-entry input evidence where a session was opened (`./flow-stage.ts`): a sealed
   * reference or an unknown code, never a value.
   */
  flowRun?: { outcome: AutomationStudioAnswerFirstFlowRunOutcome; wentOut: boolean; /** Its client went away before its end, so where it stopped says nothing of the Flow. */ clientLeft?: true | undefined; judged?: "yes" | "no" | "unsure"; inputUse?: AutomationStudioInputUseObservation | undefined } | undefined;
  /** A round has made a decision since the saved Flow's run (`./path.ts`). */
  decidedAfterRun: boolean;
  /** A person pressed Run again (`../run-again/`): its record started empty; its run still checks each stated control before it presses. */
  askedAgain: boolean;
  /** A carry-on's: what the attempt had when the person pressed. Absent on an attempt's first segment. */
  prior?: AutomationStudioAnswerFirstAttemptPrior | undefined;
  /** The ids of the steps a forward run passed in this attempt (`./path.ts`, `../flow-run/stand-in.ts`). */
  forwardPassed: Set<string>;
  attemptId: string;
  ordinal: number;
  runId: string;
  startedAtMs: number;
  /** One reference for data processing across every segment of this logical attempt, independent of runtime segment timing. */
  processingReferenceTimeMs?: number | undefined;
  /** When this segment began: the gap before a person's press is no time spent working. */
  segmentStartedAtMs: number;
  record: AutomationStudioAttemptActRecord;
  /** How `record` is written; an achieved ending says so here, and every write after carries the done mark (`../run-acts/act-writes.ts`, t1124). */
  actWrites: { endedAchieved(): void; persist(data: AutomationStudioAttemptActRecordData): Promise<void> };
  /** One per attempt, handed to every round (t859): what was tried and how, across fresh rounds. */
  tried: AutomationStudioLlmLoopAttemptRecord;
  /** How many landings of one act the person's request asks for (`../../../../../runtime/answer-first/asked-count/`). */
  asked: AutomationStudioAnswerFirstAskedRepeats;
  /** The act of the request the latest decision says its call does, for `asked`: which act, never how many. */
  claim?: string | undefined;
  sink: AutomationStudioAnswerFirstRowSink;
  /** The attempt's one result (`../result-feed/`): which of the rows the sink stores are the answer. */
  result: AutomationStudioAnswerFirstResultFeed;
  session: AutomationStudioAnswerFirstSession;
  witnesses: AutomationStudioAnswerFirstWitnesses;
  completion: AutomationStudioAnswerFirstCompletionCheck;
  /** Everything the attempt did on the site, for its judge: every call its chain sent and every step a saved Flow's run made, held across a resume (`../trail/`, t963). */
  trail: AutomationStudioResultTrailStep[];
  /** What `core.set_result_processing` holds for this attempt's result (`./result-processing.ts`, t970); absent until it is set. */
  resultProcessing?: AutomationStudioFlowDraftResultProcessing | undefined;
  permissions: AutomationStudioFlowBootstrapActionPermissions;
  /** The domain's tools the chain sends to now: the arrival's until the page has got there, then the ones with no start location. */
  options: AutomationStudioHarnessOptionLoopBinding;
  /** The draft as the latest decision was shown it: what a fresh round is seeded with, and what the ending saves. */
  steps: AutomationStudioFlowDraftStep[];
  usage: { estimatedInputTokens: number; inputTokens: number; outputTokens: number; totalTokens: number };
  liveSteps: number;
  /** A call came back answered, so the page has got to where the Flow starts. */
  arrived: boolean;
  loopsCaught: AutomationStudioTaskAttemptLoopsCaught;
  /** How its waits for a failing model are taken and what they share: one for all its model work, whichever stage, round or repair turn it is in (`../../../../../runtime/models/retry/pacing.ts`). */
  pacing: AutomationStudioLlmModelPacing;
  /** A repair turn ended on what would end every turn after it the same way, and it was said: no other turn asks (`./rounds.ts`). */
  repairEnded?: boolean | undefined;
  /** Draft flow signature whose offline check last failed before entering repair, plus failing step summary/details (`../offline-engine/after-draft.ts`, `./round.ts`). */
  offlineFailedDraft?: { signature: string; failingSummary: string; failures?: readonly JsonObject[] | undefined; said?: string | undefined } | undefined;
  /** Silences of the model service in a row (`../../../../../runtime/answer-first/keep-going/backoff.ts`). */
  backoffs: number;
  /** Time spent waiting on a person or a silent service, which a round's own clock leaves out. */
  waitedMs: number;
  /** Loop detection's last rung fired: the next round is steered onto a different way, and the person is asked without waiting (`./rounds.ts`). */
  askPerson: boolean;
  /** What the last rung stopped on, which the person's question is built from (`../loop-signal/stuck-question.ts`). */
  stuck?: AutomationStudioAnswerFirstStuck | undefined;
  /** The person's own words, each time they answered a question the attempt posted when it was stuck: every later round is told them as guidance. */
  personSaid?: string[] | undefined;
  /** The latest decision's number in its round, for the step log of what follows from it. */
  decidedAt?: number | undefined;
  /** A completion refused again ended this round (`./round.ts`): it reads as a round that kept repeating itself. */
  refusalEndedRound?: boolean | undefined;
  /** `finish_with_best` requested terminal completion with best gathered evidence/answer (`./round.ts`). */
  finishWithBestEnded?: boolean | undefined;
  /** Best-effort summary/reason kept when `finish_with_best` ended without judge confirmation. */
  finishWithBestReason?: string | undefined;
  /** Set by a round whose person-only check ended it. */
  personEnded?: "stopped" | "timed_out" | "unreachable" | "cancelled" | undefined;
  /** The refusal the rounds ended on where no model call was ever made: thrown on, to become a setup step (`../setup/`). */
  setupRefusal?: unknown;
  /** The clients its runtime acts through (`../client-wait/`); absent, the runtime needs none. */
  clients?: AutomationRuntimeClients | undefined;
  /** It has work only a client can do: its saved Flow has steps that act, or its rounds began. The judge is then never asked with none connected. */
  clientNeeded?: boolean | undefined;
  /** The classes of act the person refused that the task needs, as its start learned them (`../chat-permission/`); said where the run ends without its result. */
  declined?: readonly string[] | undefined;
  /** What the attempt waits for right now, for its stored row. */
  waitingFor?: "permission" | "person_only_check" | "stuck_in_a_loop" | undefined;
  /** What the offline engine said of the draft against the Flow's recordings (`../offline-engine/`); absent where it was skipped. */
  simulation?: AutomationStudioTaskAttemptSimulation | undefined;
  /** The attempt's open run control (`../run-control/`): what a person's take over holds. Absent without one. */
  control?: AutomationStudioRunControlGate | undefined;
  /** Calls the run control has seen go out, for the step it names. */
  controlSteps?: number | undefined;
  /** A run the person held was stopped while held: an ending as a person's Stop is (`./rounds.ts`). */
  controlStopped?: boolean | undefined;
};
