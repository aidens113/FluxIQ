// Test support (t1130): a FluxNode run with a secret input (`format: "secret"`) that Core went down under, on the lending
// library with a scripted model (`../../library-lane.ts`), none of the Lab's scenarios. The run renews the card and its answer
// is lost, as a dropped connection leaves it, so the act may have landed; then Core restarts while the run still works.
//
// `endingWritten` says how Core went down: closing, so the run's attempt answers that it was interrupted and its record
// keeps that ending; or stopping before it wrote the run's ending at all, so its record has none (the record as it stood
// while the run worked is written back once the closed service has let go of it).
import type { FluxNodeEventAnswer, FluxNodeRunEvent, FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../../../core/index.ts";
import { ProgramJsonStore } from "../../../../../../persistence/program-state/storage.ts";
import { RENEW_CARD, runNode } from "../../../../answer-first/tests/fake-library.ts";
import { automationStudioAnswerFirstTaskMemoryOf } from "../../../../answer-first/task-memory/index.ts";
import { fluxNodeLane, OWNER, type FluxNodeLane } from "../../library-lane.ts";

const SECRET = "card-code-5521";
const NOTE = "moving house";
const pressCard = (callId = "card") => runNode(callId, RENEW_CARD, {}, ["modify_existing"], { add: true });
const nothingAsked = (_event: FluxNodeRunEvent): FluxNodeEventAnswer | undefined => undefined;

/** A FluxNode that renews the card, given a note and a card code it keeps secret. No check and no judge: a run is its own act. */
function codedSpec(): FluxNodeSpecInput {
  return {
    name: "library.renew-card-coded", runtime: "library", goal: "Renew my library card, noting {note}.", start: "library://account",
    inputs: { type: "object", properties: { note: { type: "string" }, code: { type: "string", format: "secret" } }, required: ["note", "code"] },
    scope: { acts: ["change"] }, hasCheck: false, options: { judge: "off" }
  };
}

/** The card's press by hand renews it and then its answer is lost: the act may have landed. */
function dropCardAnswers(lane: FluxNodeLane): void {
  const { calls } = lane.library;
  const push = calls.push.bind(calls);
  calls.push = (...items) => {
    const count = push(...items);
    if (items.some((item) => item.value.node === RENEW_CARD && item.value.replay === undefined)) {
      lane.library.renewals.card = (lane.library.renewals.card ?? 0) + 1;
      throw new Error("The connection dropped before the card's answer came back.");
    }
    return count;
  };
}

/** The run's stored record, wherever its project keeps it. */
async function storedRecord(lane: FluxNodeLane, runId: string): Promise<{ store: ProgramJsonStore; record: JsonObject }> {
  for (const project of (await lane.service.listProjects("library")).projects) {
    const store = new ProgramJsonStore(lane.service.projectPaths.projectFile(project.id, "fluxnode", "runs", `${runId}.json`), () => ({}));
    const record = await store.read();
    if (Object.keys(record).length) return { store, record };
  }
  throw new Error(`no stored record of ${runId}`);
}

/** Every act scope the library's tasks hold, with the states of its acts. */
export async function actScopes(lane: FluxNodeLane): Promise<Record<string, string[]>> {
  const memory = automationStudioAnswerFirstTaskMemoryOf(lane.service, { paths: lane.service.projectPaths, projects: lane.service.projects });
  const scopes: Record<string, string[]> = {};
  for (const project of (await lane.service.listProjects("library")).projects) {
    for (const task of await memory.list(project.id)) {
      for (const [scope, held] of Object.entries(task.actsByScope ?? {})) scopes[scope] = held.data.acts.map((act) => act.state);
    }
  }
  return scopes;
}

/**
 * Starts `body` with the model making `decisions` and then not answering again, and Core goes down under it while it
 * waits (`endingWritten`, above); `whileWorking` is called before it does. Every run still going is gone down under with
 * it, a pipeline's calls too. Answers the run's id, and its record as it stood while it worked.
 */
export async function coreWentDownUnder(lane: FluxNodeLane, body: unknown, given: { decisions: readonly JsonObject[]; endingWritten: boolean; whileWorking?: (runId: string) => Promise<void> }): Promise<{ runId: string; recordWhileWorking: JsonObject; scopesBefore: Record<string, string[]> }> {
  let reached: () => void = () => undefined;
  const working = new Promise<void>((resolve) => { reached = resolve; });
  const { runId } = await lane.begin(body, {
    taskProcessing: null, answers: nothingAsked,
    script: [...given.decisions, async () => {
      reached();
      return await new Promise<never>(() => undefined);
    }]
  });
  await working;
  await given.whileWorking?.(runId);
  const listed = await lane.fluxNodes.list(OWNER, { limit: 50, state: "running" });
  if (!listed.ok) throw new Error(`list refused: ${JSON.stringify(listed.refusal)}`);
  const going = await Promise.all(listed.value.runs.map(async (run) => (await storedRecord(lane, run.runId)).record));
  const scopesBefore = await actScopes(lane);
  const before = lane.fluxNodes;
  await lane.restartCore();
  await before.close?.();
  if (!given.endingWritten) for (const record of going) await (await storedRecord(lane, String(record["runId"]))).store.write(record);
  return { runId, recordWhileWorking: going.find((record) => record["runId"] === runId) ?? {}, scopesBefore };
}

/** The coded run, started and gone down under; the restarted FluxNode service is `lane.fluxNodes`. */
export async function secretRunCoreWentDownUnder(cleanups: (() => Promise<void>)[], given: { endingWritten: boolean; note?: string }) {
  const lane = await fluxNodeLane(cleanups);
  dropCardAnswers(lane);
  const note = given.note ?? NOTE;
  const down = await coreWentDownUnder(lane, { spec: codedSpec(), inputs: { note, code: SECRET } }, { decisions: [pressCard()], endingWritten: given.endingWritten });
  return {
    ...down, lane, handle: `resume.${down.runId}`, secret: SECRET, note, pressCard, nothingAsked,
    actScopes: () => actScopes(lane), storedRecord: (runId: string) => storedRecord(lane, runId)
  };
}
