import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionConsequence } from "../../../action-permission-requests/index.ts";
import type { AutomationStudioFlowBuildPlan } from "../plan/index.ts";
import type { AutomationStudioSiteResetTrialActPlace } from "../site-reset/index.ts";
import type { AutomationStudioSiteResetWitnessStamp } from "../reset-admission/index.ts";
import type { AutomationStudioFlowInstruction } from "../../../../flows/authoring/model/index.ts";
import type { AutomationStudioTrialChangeAct, AutomationStudioTrialChangeOutcome } from "../trial-change/index.ts";

/** Historical owner-enumerated bytes, never pinned-read or execution authority. */
export type AutomationStudioCandidateOriginalSources = {
  schemaVersion: "candidate.original_sources.v1";
  projectId: string;
  flowId: string;
  inventoryInstructionIds: readonly string[];
  instructions: readonly AutomationStudioFlowInstruction[];
  effectiveInstructionIds: readonly string[];
  excludedInstructionIds: readonly string[];
};
export type AutomationStudioCandidateOriginalSourceBinding = {
  originalSources: AutomationStudioCandidateOriginalSources;
  originalInstructionsDigest: string;
};

/** Static submission receipt. It grants neither execution nor promotion. */
export type AutomationStudioFlowCandidate = {
  revision: number;
  digest: string;
  baseDependencyDigest: string;
  status: "draft";
  summary: string;
  buildPlan: AutomationStudioFlowBuildPlan;
  changedPaths: string[];
  fingerprintVersion?: "candidate.plan+original_sources.v2";
  originalInstructionsDigest?: string;
};

/**
 * One trial of a submitted candidate: Core runs that exact candidate once from
 * its declared start and judges only what the trial did. The port is injected
 * by the service that owns execution and judging; the authoring loop only asks
 * and records the answer. `candidate` is the exact submission `revision` and
 * `digest` name, so the port runs the bytes the verdict is bound to.
 */
export type AutomationStudioCandidateTrialRequest = {
  candidateId: string;
  revision: number;
  digest: string;
  signal: AbortSignal;
  candidate: Readonly<AutomationStudioFlowCandidate>;
  /**
   * What of this build was already on the site when the trial began, one
   * entry per act or difference in Core's or the domain's words
   * (`../site-reset/trial-policy.ts`, `startedWith`; t471). The judge is told,
   * so a row the build had already done is read as done, not as the Flow's
   * work or its failure. Absent when the site was as the build found it.
   */
  startedWith?: readonly string[];
  /**
   * Each earlier judged trial of this build's advice, oldest first, at most
   * three, with Core's finding of whether this revision changed what it named
   * (t752, `./earlier-advice-memory.ts`): the judge is told it, last in its
   * summary. Absent where no trial of another revision gave advice.
   */
  earlierAdvice?: readonly import("../../../result-verification/contracts/index.ts").AutomationStudioResultEarlierAdvice[];
  /**
   * What the live trial changed on the site (t775): Core read each place a lasting step's change shows just before the
   * trial; the port calls this after its end view and before its judge, with the trial's acts (landed, and passed over as
   * already in the asked state), and hands the packet and Core's findings to the judge's summary as `siteChange`. Absent
   * for an offline trial, which changes nothing, and where nothing of the change could be read.
   */
  siteChange?: (acts: readonly AutomationStudioTrialChangeAct[], signal?: AbortSignal) => Promise<AutomationStudioTrialChangeOutcome>;
};

export const AUTOMATION_STUDIO_CANDIDATE_TRIAL_VERDICTS = Object.freeze(["yes", "no", "unsure", "not_judged", "execution_failed"] as const);
export type AutomationStudioCandidateTrialVerdict = (typeof AUTOMATION_STUDIO_CANDIDATE_TRIAL_VERDICTS)[number];

/**
 * One lasting act a trial's run made that landed (t462): a step whose node
 * declared a lasting consequence and that succeeded, so the site keeps its
 * effect after the trial. Read off the trial's own trace
 * (`../../service/candidate-trial/`); the build undoes it before its next
 * trial (`../site-reset/`).
 */
export type AutomationStudioCandidateTrialAct = {
  /** The step's number, as the trial's `feedback.steps` numbers it. */
  step: number;
  definitionId: string;
  label?: string;
  /** The words of the control the step acted on, as the feedback gives them. */
  control?: string;
  consequences: AutomationStudioActionConsequence[];
  /**
   * Its step declared no lasting consequence (`consequences` empty) but changed
   * its own page in place, so it is possibly lasting (t593): a project build's
   * ledgers record it and never ask for it (`../site-reset/ledger.ts`); a
   * gate that keeps only declared acts drops it.
   */
  possible?: true;
  /**
   * What its step's reversible lasting act is witnessed by (t751, R3 door 2):
   * the stamp Core's admission gave the step at submission, read off the Flow
   * node's metadata (`./reset-witness-key.ts`) and valid as a stamp. Absent
   * where the step carried none.
   */
  witness?: AutomationStudioSiteResetWitnessStamp;
};

/** What the trial port answers. Only `yes` for the exact latest revision and digest lets the model complete. */
export type AutomationStudioCandidateTrialResult = {
  revision: number;
  digest: string;
  verdict: AutomationStudioCandidateTrialVerdict;
  /** Bounded JSON for the model: what the trial did and why the verdict, never exploration evidence. */
  feedback: JsonObject;
  /**
   * The rows Core holds of each read of the judged trial (the stored sample rows and the rows a condition alone left out), one list per read,
   * column id to text (t800). Beside the feedback and never in it: the model is shown none of them, only what `rowMark` says. Read by the
   * listed-values advice at a submission to name the field that separates kept from left-out rows. Absent where the trial held none.
   */
  sampleRows?: Array<Record<string, string>>[];
  trialRunId?: string;
  /** The trial's lasting acts that landed, whatever its verdict (t462), each with where its step sat and what it made (L1). Absent when it made none or ran nothing. */
  acts?: Array<AutomationStudioCandidateTrialAct & AutomationStudioSiteResetTrialActPlace>;
  /**
   * Every act of the build a deployment's start hook took back before this
   * trial or an earlier one (t504): its id, what it did, and the exploration
   * call that made it. Set by the trial gate on the result it keeps, never
   * read from a port; absent when no hook took back anything of the build.
   */
  absorbedByStartReset?: Array<{ act: string; did: string; call?: string }>;
};
