// Types of the offline trials (traces and offline trials, P4): what a trial is
// asked to run, on which recorded trace and in which build phase, and what its
// runner's outcome carries beside the trial evidence result (U5) that says what
// that outcome rests on. The candidate and subflow trial runners went with the
// candidate build (t1114 B8b); the answer-first offline engine reads these.

import type { ClientGatewayClientHello, ClientGatewayService, ClientGatewayTraceReevaluator, ClientGatewayTraceStore } from "../../../../client-gateway/index.ts";
import type { AutomationStudioTrialEvidenceReasonCode } from "../../../../flows/authoring/model/index.ts";
import type { AutomationStudioCandidateTrialRequest, AutomationStudioCandidateTrialVerdict } from "../../../../runtime/flow-authoring/bootstrap/candidate/index.ts";
import type { AutomationStudioCandidateTrialPorts, AutomationStudioCandidateTrialRecord } from "../candidate-trial/index.ts";

/**
 * The build phase asking for the trial. Offline trials stay out of
 * exploration (Decision 2): `exploration` is refused with
 * `offline_not_allowed_in_phase`; `test` and `repair` may run one.
 */
export type AutomationStudioOfflineTrialPhase = "exploration" | "test" | "repair";

/** The gateway the trial's matcher session is attached to, fed through and detached from: the trial's own live gateway. */
export type AutomationStudioOfflineTrialGateway = Pick<ClientGatewayService, "attachScopedSession" | "receiveRaw" | "receiveTraceArtifact" | "disconnect">;

/** The recorded trace an offline trial runs on: a live trial's `test` trace, by its store and id. */
export type AutomationStudioOfflineTrialSource = {
  store: ClientGatewayTraceStore;
  traceId: string;
  /** The trace's reference to the session the matcher stands in for; default: the one session its operations went to. */
  sessionRef?: string | undefined;
};

/**
 * What every offline trial is given besides what its runner runs: the
 * recorded trace, the gateway its matcher session is attached to, the build
 * phase, and how the trace is read (`./matcher-session.ts`).
 */
export type AutomationStudioOfflineTrialSessionInput = {
  source: AutomationStudioOfflineTrialSource;
  gateway: AutomationStudioOfflineTrialGateway;
  phase: AutomationStudioOfflineTrialPhase;
  /** The contract versions this reader speaks; default: the versions the host's trace episodes record (`./reader-contracts.ts`). */
  contractVersions?: Readonly<Record<string, string>> | undefined;
  /**
   * The public view of the session the trace stands for, used only when the
   * trace recorded none (no `session.claimed`): in a build, the live session's
   * public view for the same client. It never replaces a recorded view. With
   * neither, the trial is refused before anything runs (`incomplete_capture`).
   */
  sessionView?: ClientGatewayClientHello | undefined;
  /**
   * Handed to the trace matcher (P5): asked to answer a changed command that
   * keeps the recorded action type, from what the trace recorded up to that
   * operation. Without it, every changed command is an evidence gap.
   */
  reevaluator?: ClientGatewayTraceReevaluator | undefined;
};

export type AutomationStudioOfflineCandidateTrialInput = AutomationStudioOfflineTrialSessionInput & {
  /** The candidate trial request, exactly as a live trial gets it. */
  request: AutomationStudioCandidateTrialRequest;
  /** The trial ports, exactly as a live trial gets them; the trial runs with their `environment` replaced by the trace environment. */
  ports: AutomationStudioCandidateTrialPorts;
  /** The goal contract the result is bound to; default: the candidate's original instructions digest, as the trial runner binds it. */
  goalContractVersion?: string | undefined;
};

/**
 * What the trial evidence result reads of a trial runner's outcome: how the
 * run ended, the revision and digest tried, and the judge's verdict.
 */
export type AutomationStudioOfflineTrialRunOutcome = {
  record: { execution: AutomationStudioCandidateTrialRecord["execution"]; revision: number; digest: string };
  result: { verdict: AutomationStudioCandidateTrialVerdict };
};

/** Something the offline trial took from outside its trace, declared with every result it produced: what, and why it cannot carry what the candidate did. */
export type AutomationStudioOfflineTrialNormalization = {
  field: string;
  reason: string;
};

/** Why an offline trial was not run: nothing ran, nothing was judged, and no evidence result exists. */
export type AutomationStudioOfflineTrialRefusal = {
  status: "refused";
  reasonCode: AutomationStudioTrialEvidenceReasonCode;
  detail: string;
};
