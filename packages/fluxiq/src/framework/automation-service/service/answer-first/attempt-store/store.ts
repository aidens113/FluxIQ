// What an attempt left, beside the Flow (t861, plan D8, D11): the attempts at this Flow's
// task, oldest first, each with its result, the steps it wrote where they could not be
// assembled into a draft, and what it tried. The Answer lane reads it through
// `get`, `latest` and `list`, and needs nothing of `service.ts`.
//
// **Strict on read.** Each record goes back through the contract's own parser, as anything
// a client is told must. A file that is there and does not read says so
// (`AutomationStudioAnswerFirstAttemptsUnreadable`), since reading it as absent would show a
// person's result as never having happened. A new attempt's save replaces a file nobody can
// read, keeping it aside as `.unreadable`: the attempt it is saving must not be lost to one
// that already is.
//
// **With no data root it lives in memory for this service**, as the act record's store does.
// A write is one at a time per Flow, so an ending and a person's add-budget cannot lose
// each other's record.

import { rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { parseAutomationStudioTaskAttempt, parseAutomationStudioTaskResult, parseAutomationStudioTriedRecord } from "@fluxiq/contracts/automation";
import type { JsonObject } from "../../../../../core/index.ts";
import { ProgramJsonStore } from "../../../../persistence/program-state/storage.ts";
import type { AutomationStudioFlowPaths, AutomationStudioProjectPaths } from "../../paths/index.ts";
import type { AutomationStudioProjectStore } from "../../projects/index.ts";
import { automationStudioAnswerFirstKeptNewest } from "../kept-newest/index.ts";
import { automationStudioAnswerFirstAttemptsGoingOn } from "./going-on.ts";
import { AutomationStudioAnswerFirstAttemptLocator } from "./locator.ts";
import type { AutomationStudioAnswerFirstAttemptRecord } from "./record.ts";
import { AutomationStudioAnswerFirstAttemptsUnreadable } from "./unreadable.ts";
import { automationStudioAnswerFirstReplayVerdictRead } from "./replay-verdict.ts";
import { readAutomationStudioAnswerFirstProcessingDeclaration } from "../result-processing/index.ts";
import { readAutomationStudioAnswerFirstResultEvidence } from "../result-feed/index.ts";
import { automationStudioReadJudgeCheckpoint, type AutomationStudioJudgeEvidenceCheckpoint } from "../../../../../runtime/result-verification/index.ts";
import { readAutomationStudioAnswerFirstJudgeEvidenceIssue, type AutomationStudioAnswerFirstJudgeEvidenceIssue } from "./judge-evidence-issue.ts";
import { automationStudioAnswerFirstJournalOwners } from "../trail/index.ts";

const STORE_FILE = "answer-attempts.json";
const KIND = "answer_first_attempts";
/** The ended attempts kept per Flow, newest: a task repeated for years stays one file. One that can be carried on is kept however old (t1131 finding 16). */
const KEPT_ATTEMPTS = 100;

type Stored = { kind: typeof KIND; schemaVersion: 1; projectId: string; flowId: string; attempts: AutomationStudioAnswerFirstAttemptRecord[] };

export class AutomationStudioAnswerFirstAttemptStore {
  private readonly memory = new Map<string, Stored>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly issueOwners = new WeakMap<object, string>();
  /** Where each attempt is, and which Flows a thread holds (`./locator.ts`). */
  readonly locator: AutomationStudioAnswerFirstAttemptLocator;

  /** `achieved` hears of each attempt saved as achieved. */
  constructor(private readonly paths: Pick<AutomationStudioProjectPaths, "root">, private readonly flows: Pick<AutomationStudioFlowPaths, "flowDirectory">, private readonly projects: Pick<AutomationStudioProjectStore, "ensureProjectStructure">, private readonly achieved: (attemptId: string) => void = () => undefined) {
    this.locator = new AutomationStudioAnswerFirstAttemptLocator(paths, projects);
  }

  /** Every attempt kept for this Flow, oldest first. Throws `AutomationStudioAnswerFirstAttemptsUnreadable` where a file is there and cannot be read. */
  async list(projectId: string, flowId: string): Promise<AutomationStudioAnswerFirstAttemptRecord[]> {
    return structuredClone((await this.read(projectId, flowId))?.attempts ?? []);
  }

  /** One attempt by its id, or none. */
  async get(projectId: string, flowId: string, attemptId: string): Promise<AutomationStudioAnswerFirstAttemptRecord | undefined> {
    return (await this.list(projectId, flowId)).find((record) => record.attempt.attemptId === attemptId);
  }

  /** The Flow's latest attempt, or none. */
  async latest(projectId: string, flowId: string): Promise<AutomationStudioAnswerFirstAttemptRecord | undefined> {
    return (await this.list(projectId, flowId)).at(-1);
  }

  /** Writes this attempt, in its place if it is there already and at the end if not. */
  async save(projectId: string, flowId: string, record: AutomationStudioAnswerFirstAttemptRecord, options?: { sourceOwner?: object | undefined }): Promise<void> {
    if (record.fluxNodeRunId !== undefined && (typeof record.fluxNodeRunId !== "string" || record.fluxNodeRunId.trim().length === 0)) throw new Error("Invalid FluxNode run id.");
    if (record.processingReferenceTimeMs !== undefined && (!Number.isSafeInteger(record.processingReferenceTimeMs) || record.processingReferenceTimeMs < 0)) throw new Error("Invalid processing reference time.");
    if (record.processing !== undefined && !readAutomationStudioAnswerFirstProcessingDeclaration(record.processing)) throw new Error("Invalid processing declaration.");
    if (record.resultEvidence !== undefined && !readAutomationStudioAnswerFirstResultEvidence(record.resultEvidence)) throw new Error("Invalid result page provenance.");
    const publications = Object.hasOwn(record, "publications") ? readPublications(record.publications) : undefined;
    const hasJudgeEvidence = Object.hasOwn(record, "judgeEvidence");
    const parsedJudgeEvidence = hasJudgeEvidence ? automationStudioReadJudgeCheckpoint(record.judgeEvidence) : undefined;
    const rejectedJudgeEvidence = hasJudgeEvidence && record.judgeEvidence !== null && parsedJudgeEvidence === undefined;
    const hasIssue = Object.hasOwn(record, "judgeEvidenceIssue");
    const parsedIssue = hasIssue ? readAutomationStudioAnswerFirstJudgeEvidenceIssue(record.judgeEvidenceIssue) : undefined;
    const rejectedIssue = hasIssue && record.judgeEvidenceIssue !== null && parsedIssue === undefined;
    const safeRecord = { ...record, ...(publications === undefined ? {} : { publications }), ...(hasJudgeEvidence ? { judgeEvidence: parsedJudgeEvidence ?? null } : {}), ...(hasIssue ? { judgeEvidenceIssue: parsedIssue ?? null } : {}) };
    await this.queued(projectId, flowId, async () => {
      const attempts = (await this.readOrSetAside(projectId, flowId))?.attempts ?? [];
      const at = attempts.findIndex((each) => each.attempt.attemptId === record.attempt.attemptId);
      const previous = at < 0 ? undefined : attempts[at];
      const rejectedRecovery = parsedIssue?.recoveredAtRevision !== undefined && !isDeepStrictEqual(parsedIssue, previous?.judgeEvidenceIssue);
      let conflict = false;
      if (at >= 0) {
        const merged = withLatestCheckpoint(attempts[at]!, structuredClone(safeRecord));
        attempts[at] = merged.record;
        conflict = merged.conflict;
      } else attempts.push(structuredClone(safeRecord));
      const slot = at < 0 ? attempts.length - 1 : at;
      const rejected = conflict || rejectedJudgeEvidence || rejectedIssue || rejectedRecovery;
      const warning = rejected ? this.withJudgeIssue(previous ?? safeRecord, attempts[slot]!, rejectedIssue || rejectedRecovery ? "checkpoint_issue_invalid" : conflict ? "checkpoint_conflict" : "checkpoint_rejected", options?.sourceOwner) : undefined;
      if (warning) attempts[slot] = warning.record;
      else attempts[slot] = this.unclaimedJudgeIssue(attempts[slot]!, options?.sourceOwner);
      const goingOn = automationStudioAnswerFirstAttemptsGoingOn(attempts);
      await this.write({ kind: KIND, schemaVersion: 1, projectId, flowId, attempts: automationStudioAnswerFirstKeptNewest(attempts, KEPT_ATTEMPTS, (each) => goingOn.has(each.attempt.attemptId)) });
      if (record.attempt.status === "achieved") this.achieved(record.attempt.attemptId);
      if (warning?.owner) this.issueOwners.set(warning.owner, warning.issue.receipt);
      // After the row, so a failure here costs the lookup by id and never the row; the caller's next save tries again.
      await this.locator.noteAttempt(projectId, record.attempt.attemptId, flowId, goingOn);
      // The actual result/effects and processing fields were kept above.
      // Only the conflicting optional metadata was refused.
      if (rejected) throw new Error(conflict ? "Semantic evidence checkpoint revision conflict; actual attempt data was saved." : "Invalid semantic evidence checkpoint; actual attempt data was saved.");
    });
  }

  /** Metadata-only ordered save after a real call/Flow. It never republishes or evaluates rows, or changes an action's outcome. */
  async saveJudgeEvidence(projectId: string, flowId: string, attemptId: string, checkpoint: AutomationStudioJudgeEvidenceCheckpoint, options?: { sourceOwner?: object | undefined }): Promise<{ recoveredReceipt: string; revision: number } | undefined> {
    const judgeEvidence = automationStudioReadJudgeCheckpoint(checkpoint);
    return await this.queued(projectId, flowId, async () => {
      const stored = await this.read(projectId, flowId);
      const at = stored?.attempts.findIndex((each) => each.attempt.attemptId === attemptId) ?? -1;
      if (!stored || at < 0) throw new Error("The attempt's semantic evidence checkpoint has no stored attempt.");
      const attempts = [...stored.attempts];
      const previous = attempts[at]!;
      const merged = judgeEvidence === undefined ? undefined : withLatestCheckpoint(previous, { ...previous, judgeEvidence });
      if (merged === undefined || merged.conflict) {
        // Only the durable coverage warning changes on refusal; prior
        // journal, actual task/result and all P2 fields stay intact.
        const warning = this.withJudgeIssue(previous, previous, merged?.conflict ? "checkpoint_conflict" : "checkpoint_rejected", options?.sourceOwner);
        attempts[at] = warning.record;
        await this.write({ ...stored, attempts });
        if (warning.owner) this.issueOwners.set(warning.owner, warning.issue.receipt);
        throw new Error(merged?.conflict ? "Semantic evidence checkpoint revision conflict." : "Invalid semantic evidence checkpoint.");
      }
      const issue = previous.judgeEvidenceIssue;
      const sourceOwner = options?.sourceOwner;
      const clear = issue != null && issue.recoveredAtRevision === undefined && judgeEvidence !== undefined && judgeEvidence.revision > issue.revision && judgeEvidence.revision >= (previous.judgeEvidence?.revision ?? 0) && automationStudioAnswerFirstJournalOwners.has(sourceOwner) && this.issueOwners.get(sourceOwner) === issue.receipt;
      if (merged.record.judgeEvidence === previous.judgeEvidence && !clear) return;
      attempts[at] = clear ? { ...merged.record, judgeEvidenceIssue: { ...issue!, recoveredAtRevision: judgeEvidence!.revision } } : this.unclaimedJudgeIssue(merged.record, sourceOwner);
      await this.write({ ...stored, attempts });
      if (clear && sourceOwner) this.issueOwners.delete(sourceOwner);
      return clear ? { recoveredReceipt: issue!.receipt, revision: judgeEvidence!.revision } : undefined;
    });
  }

  /** Writes what the task's memory decided of the Flow this attempt left onto its row, and nothing else of the row. Throws where the attempt has no stored row. */
  async saveProvenWhole(projectId: string, flowId: string, attemptId: string, provenWhole: boolean): Promise<void> {
    await this.queued(projectId, flowId, async () => {
      const stored = await this.read(projectId, flowId);
      if (!stored?.attempts.some((each) => each.attempt.attemptId === attemptId)) throw new Error("The attempt whose Flow was decided on has no stored row.");
      await this.write({ ...stored, attempts: stored.attempts.map((each) => (each.attempt.attemptId === attemptId ? { ...each, provenWhole } : each)) });
    });
  }

  private withJudgeIssue(previous: AutomationStudioAnswerFirstAttemptRecord, record: AutomationStudioAnswerFirstAttemptRecord, code: AutomationStudioAnswerFirstJudgeEvidenceIssue["code"], sourceOwner: object | undefined): { record: AutomationStudioAnswerFirstAttemptRecord; issue: AutomationStudioAnswerFirstJudgeEvidenceIssue; owner?: object } {
    const earlier = previous.judgeEvidenceIssue;
    const owner = automationStudioAnswerFirstJournalOwners.has(sourceOwner) && (!Object.hasOwn(previous, "judgeEvidenceIssue") || (earlier != null && (earlier.recoveredAtRevision !== undefined || this.issueOwners.get(sourceOwner) === earlier.receipt))) ? sourceOwner : undefined;
    const issue: AutomationStudioAnswerFirstJudgeEvidenceIssue = { version: 1, receipt: randomUUID(), revision: Math.max(previous.judgeEvidence?.revision ?? 0, record.judgeEvidence?.revision ?? 0), code: Object.hasOwn(previous, "judgeEvidenceIssue") && earlier === null ? "checkpoint_issue_invalid" : code };
    return { record: { ...record, judgeEvidenceIssue: issue }, issue, ...(owner === undefined ? {} : { owner }) };
  }

  /** A writer without the original uninterrupted source cannot preserve an old owner's clearing receipt. */
  private unclaimedJudgeIssue(record: AutomationStudioAnswerFirstAttemptRecord, sourceOwner: object | undefined): AutomationStudioAnswerFirstAttemptRecord {
    const issue = record.judgeEvidenceIssue;
    if (issue == null || issue.recoveredAtRevision !== undefined || (automationStudioAnswerFirstJournalOwners.has(sourceOwner) && this.issueOwners.get(sourceOwner) === issue.receipt)) return record;
    return { ...record, judgeEvidenceIssue: { ...issue, receipt: randomUUID() } };
  }

  /**
   * Takes back a row whose attempt never started: a setup step found before any model call, where
   * nothing was tried, so no attempt happened and none may be left showing as working.
   */
  async remove(projectId: string, flowId: string, attemptId: string): Promise<void> {
    await this.queued(projectId, flowId, async () => {
      const stored = await this.read(projectId, flowId);
      if (!stored?.attempts.some((each) => each.attempt.attemptId === attemptId)) return;
      const attempts = stored.attempts.filter((each) => each.attempt.attemptId !== attemptId);
      await this.write({ ...stored, attempts });
      await this.locator.noteGoingOn(projectId, flowId, automationStudioAnswerFirstAttemptsGoingOn(attempts));
    });
  }

  private async read(projectId: string, flowId: string): Promise<Stored | undefined> {
    if (!this.paths.root) return this.memory.get(JSON.stringify([projectId, flowId]));
    let value: JsonObject;
    try {
      value = await new ProgramJsonStore<JsonObject>(this.file(projectId, flowId), () => ({})).read();
    } catch (error) {
      throw new AutomationStudioAnswerFirstAttemptsUnreadable(flowId, error);
    }
    if (Object.keys(value).length === 0) return undefined;
    const stored = readStored(value, projectId, flowId);
    if (!stored) throw new AutomationStudioAnswerFirstAttemptsUnreadable(flowId);
    return stored;
  }

  /** What a save builds on: a file nobody can read is moved aside rather than lost, or left to lose the attempt being saved (header). */
  private async readOrSetAside(projectId: string, flowId: string): Promise<Stored | undefined> {
    try {
      return await this.read(projectId, flowId);
    } catch (error) {
      if (!(error instanceof AutomationStudioAnswerFirstAttemptsUnreadable)) throw error;
      await rename(this.file(projectId, flowId), `${this.file(projectId, flowId)}.unreadable`);
      return undefined;
    }
  }

  private async write(stored: Stored): Promise<void> {
    if (!this.paths.root) {
      this.memory.set(JSON.stringify([stored.projectId, stored.flowId]), structuredClone(stored));
      return;
    }
    await this.projects.ensureProjectStructure(stored.projectId);
    await new ProgramJsonStore<JsonObject>(this.file(stored.projectId, stored.flowId), () => ({})).write(stored as unknown as JsonObject);
  }

  private async queued<T>(projectId: string, flowId: string, work: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([projectId, flowId]);
    const running = (this.queues.get(key) ?? Promise.resolve()).then(work, work);
    const settled = running.then(() => undefined, () => undefined);
    this.queues.set(key, settled);
    void settled.then(() => { if (this.queues.get(key) === settled) this.queues.delete(key); });
    return await running;
  }

  private file(projectId: string, flowId: string): string {
    return path.join(this.flows.flowDirectory(projectId, flowId), STORE_FILE);
  }
}

function readStored(value: JsonObject, projectId: string, flowId: string): Stored | undefined {
  if (value.kind !== KIND || value.schemaVersion !== 1 || value.projectId !== projectId || value.flowId !== flowId || !Array.isArray(value.attempts)) return undefined;
  const attempts: AutomationStudioAnswerFirstAttemptRecord[] = [];
  for (const each of value.attempts as unknown[]) {
    const read = readRecord(each);
    if (!read) return undefined;
    attempts.push(read);
  }
  return { kind: KIND, schemaVersion: 1, projectId, flowId, attempts };
}

/** Only Core-issued snapshot revisions establish chronology. Trail length/IDs do not. */
function withLatestCheckpoint(previous: AutomationStudioAnswerFirstAttemptRecord, next: AutomationStudioAnswerFirstAttemptRecord): { record: AutomationStudioAnswerFirstAttemptRecord; conflict: boolean } {
  if (Object.hasOwn(previous, "judgeEvidenceIssue")) next = { ...next, judgeEvidenceIssue: previous.judgeEvidenceIssue ?? null };
  if (!Object.hasOwn(next, "judgeEvidence") && Object.hasOwn(previous, "judgeEvidence")) return { record: { ...next, judgeEvidence: previous.judgeEvidence ?? null }, conflict: false };
  const prior = previous.judgeEvidence;
  const incoming = next.judgeEvidence;
  if (prior && incoming) {
    if (incoming.revision < prior.revision) return { record: { ...next, judgeEvidence: prior }, conflict: false };
    if (incoming.revision === prior.revision) return { record: { ...next, judgeEvidence: prior }, conflict: !isDeepStrictEqual(incoming, prior) };
  }
  if (prior && incoming === null) return { record: { ...next, judgeEvidence: prior }, conflict: true };
  return { record: next, conflict: false };
}

function readRecord(value: unknown): AutomationStudioAnswerFirstAttemptRecord | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const held = value as { attempt?: unknown; fluxNodeRunId?: unknown; result?: unknown; tried?: unknown; steps?: unknown; candidateId?: unknown; draftKept?: unknown; replay?: unknown; provenWhole?: unknown; processingReferenceTimeMs?: unknown; processing?: unknown; resultEvidence?: unknown; publications?: unknown; judgeEvidence?: unknown; judgeEvidenceIssue?: unknown };
  if (held.fluxNodeRunId !== undefined && (typeof held.fluxNodeRunId !== "string" || held.fluxNodeRunId.trim().length === 0)) return undefined;
  if (held.processingReferenceTimeMs !== undefined && (!Number.isSafeInteger(held.processingReferenceTimeMs) || (held.processingReferenceTimeMs as number) < 0)) return undefined;
  const processing = held.processing === undefined ? undefined : readAutomationStudioAnswerFirstProcessingDeclaration(held.processing);
  if (held.processing !== undefined && processing === undefined) return undefined;
  const resultEvidence = held.resultEvidence === undefined ? undefined : readAutomationStudioAnswerFirstResultEvidence(held.resultEvidence);
  if (held.resultEvidence !== undefined && resultEvidence === undefined) return undefined;
  const attempt = parseAutomationStudioTaskAttempt(held.attempt);
  if (!attempt.ok) return undefined;
  const tried = parseAutomationStudioTriedRecord(held.tried);
  if (!tried.ok) return undefined;
  const result = held.result === undefined ? undefined : parseAutomationStudioTaskResult(held.result);
  if (result && !result.ok) return undefined;
  if (held.steps !== undefined && !stepsRead(held.steps)) return undefined;
  if (held.candidateId !== undefined && typeof held.candidateId !== "string") return undefined;
  if (held.draftKept !== undefined && held.draftKept !== "not_assembled" && held.draftKept !== "not_saved") return undefined;
  const replay = held.replay === undefined ? undefined : automationStudioAnswerFirstReplayVerdictRead(held.replay);
  if (held.replay !== undefined && replay === undefined) return undefined;
  if (held.provenWhole !== undefined && typeof held.provenWhole !== "boolean") return undefined;
  return {
    attempt: attempt.attempt,
    ...(typeof held.fluxNodeRunId === "string" ? { fluxNodeRunId: held.fluxNodeRunId } : {}),
    ...(held.processingReferenceTimeMs === undefined ? {} : { processingReferenceTimeMs: held.processingReferenceTimeMs as number }),
    ...(processing === undefined ? {} : { processing }),
    ...(resultEvidence === undefined ? {} : { resultEvidence }),
    ...(Object.hasOwn(held, "publications") ? { publications: readPublications(held.publications) } : {}),
    // Reject only this optional metadata. The actual result, effects and
    // processing/source provenance must survive a malformed new field.
    ...(Object.hasOwn(held, "judgeEvidence") ? { judgeEvidence: automationStudioReadJudgeCheckpoint(held.judgeEvidence) ?? null } : {}),
    ...(Object.hasOwn(held, "judgeEvidenceIssue") ? { judgeEvidenceIssue: readAutomationStudioAnswerFirstJudgeEvidenceIssue(held.judgeEvidenceIssue) ?? null } : {}),
    tried: tried.record,
    ...(result?.ok ? { result: result.result } : {}),
    ...(held.steps !== undefined ? { steps: held.steps as AutomationStudioAnswerFirstAttemptRecord["steps"] & object } : {}),
    ...(typeof held.candidateId === "string" ? { candidateId: held.candidateId } : {}),
    ...(held.draftKept === "not_assembled" || held.draftKept === "not_saved" ? { draftKept: held.draftKept } : {}),
    ...(replay ? { replay } : {}),
    ...(typeof held.provenWhole === "boolean" ? { provenWhole: held.provenWhole } : {})
  };
}

/** Optional bookkeeping corruption cannot erase the task, real result, original clock or source evidence. */
function readPublications(value: unknown): NonNullable<AutomationStudioAnswerFirstAttemptRecord["publications"]> {
  const unknown = (): NonNullable<AutomationStudioAnswerFirstAttemptRecord["publications"]> => ({ version: 1, knownDatasetIds: [], complete: false });
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return unknown();
  const held = value as { version?: unknown; knownDatasetIds?: unknown; complete?: unknown };
  if (Reflect.ownKeys(value).some((key) => key !== "version" && key !== "knownDatasetIds" && key !== "complete") || held.version !== 1 || typeof held.complete !== "boolean" || !Array.isArray(held.knownDatasetIds)) return unknown();
  const ids = held.knownDatasetIds;
  if (!Array.from({ length: ids.length }, (_, index) => Object.hasOwn(ids, index) && typeof ids[index] === "string" && ids[index].trim().length > 0).every(Boolean) || new Set(ids).size !== ids.length) return unknown();
  return { version: 1, knownDatasetIds: [...ids] as string[], complete: held.complete };
}

/** Whether a list reads as a draft's steps: each one what the loop's seed needs of it. */
function stepsRead(value: unknown): boolean {
  return Array.isArray(value) && value.every((step: unknown) => {
    const held = step as { position?: unknown; actionId?: unknown; effect?: unknown; input?: unknown } | null;
    return typeof held === "object" && held !== null && Number.isSafeInteger(held.position) && typeof held.actionId === "string" && (held.effect === "observe" || held.effect === "mutate") && typeof held.input === "object";
  });
}
