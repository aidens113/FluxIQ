// One door for tests of what a run leaves in Core's own stores (sessions, datasets, run detail, command ledger): the FluxNode
// service over the lending library (`../library-lane.ts`), with the few moves a test of those stores needs that a plain `lane.run`
// to its end does not give. Every run here is a FluxNode run: nothing starts the engine another way (t1114 phase B, t1130 p1).
//
// - `start(body, given)`: a run begun and left going (`HarnessRun`): `stop`, `takeOver`, `handBack`, `end`.
// - `hold(title, given)`: a run whose first model decision waits until `release()`, so its runtime session is live and stored
//   while the test reads it; the session is the one `service.getRuntimeSession` serves (`HeldRun.session()`).
// - `learned()`: a first run that explores and saves the Flow later runs replay.
// - reads of the service's stores after a run: `sessionsOf`, `detailOf`, `datasetsOf`, `rowsOf`.
// What the saved Flow's engine press of "Find loans" answers instead (`lane.engine.over`), what it was pressed with
// (`lane.engineFinds`) and the model's script all stay `library-lane.ts`'s.

import type { FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioFlowRunDetail, AutomationStudioRuntimeSession } from "../../../../../../flows/authoring/model/index.ts";
import { complete } from "../../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansAsked, findLoansSpec, fluxNodeLane, OWNER } from "../library-lane.ts";

type Lane = Awaited<ReturnType<typeof fluxNodeLane>>;
type Given = NonNullable<Parameters<Lane["begin"]>[1]>;
type Datasets = Lane["service"]["runDatasets"];

/** Answers every check a run asks with a pass, as a program that is satisfied does. */
export const passes = (event: FluxNodeRunEvent) => (event.type === "check_needed" ? { type: "check_answer" as const, eventId: event.eventId, pass: true } : undefined);

export type HarnessRun = Awaited<ReturnType<Lane["begin"]>> & {
  /** The program's Stop, as the HTTP door passes it. */
  stop(reason?: string): ReturnType<Lane["fluxNodes"]["stop"]>;
  /** A person's take over and hand back of the run's live session (`run-control/`). */
  takeOver(): ReturnType<Lane["fluxNodes"]["control"]>;
  handBack(): ReturnType<Lane["fluxNodes"]["control"]>;
  /** The run, read to its end. */
  readonly end: ReturnType<Awaited<ReturnType<Lane["begin"]>>["finish"]>;
};

/** A run held before its first decision: the project it works in and the runtime session its attempt opened are live until `release`. */
export type HeldRun = HarnessRun & {
  projectId: string;
  /** The runtime session the attempt keeps for its Flow run, as the service stores it now (live while held, ended after `cancel`). */
  session(): Promise<AutomationStudioRuntimeSession>;
  /** Lets the held decision go on. */
  release(): void;
  /** Ends the run as the program's Stop does and lets it wind down: afterwards its stored session is no longer live. */
  cancel(): Promise<void>;
};

export async function fluxNodeHarness(cleanups: (() => Promise<void>)[], options: Parameters<typeof fluxNodeLane>[1] = {}) {
  const lane = await fluxNodeLane(cleanups, options);

  const start = async (body: unknown, given: Given = {}): Promise<HarnessRun> => {
    const begun = await lane.begin(body, { answers: passes, ...given });
    return {
      ...begun,
      stop: async (reason) => await lane.fluxNodes.stop(OWNER, begun.runId, reason === undefined ? {} : { reason }),
      takeOver: async () => await lane.fluxNodes.control(OWNER, begun.runId, { action: "take_over" }),
      handBack: async () => await lane.fluxNodes.control(OWNER, begun.runId, { action: "hand_back" }),
      get end() {
        return begun.finish();
      }
    };
  };

  /** The project the lane's runs work in (the newest the service holds). */
  const projectIdOf = async (): Promise<string> => {
    const { projects } = await lane.service.listProjects("library");
    const project = projects.at(-1);
    if (!project) throw new Error("the lane has no project yet");
    return project.id;
  };

  const sessionsOf = async (projectId: string): Promise<AutomationStudioRuntimeSession[]> => await lane.service.listRuntimeSessions(projectId);

  const heldSessions = new Set<string>();
  /** `spec` names the FluxNode; a second held run beside the first is another FluxNode, as one name's runs share an attempt. */
  const hold = async (title = "Atlas", given: Given = {}, spec: Parameters<typeof findLoansSpec>[0] = {}): Promise<HeldRun> => {
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const waiting = new Promise<void>((resolve) => { reached = resolve; });
    const heldDecision = async (request: Parameters<typeof findLoansAsked>[0]) => {
      reached();
      await gate;
      return findLoansAsked(request);
    };
    const script = [heldDecision, complete("Found the loans.")];
    const run = await start({ spec: findLoansSpec(spec), inputs: { title } }, { script, ...given });
    await waiting;
    const projectId = await projectIdOf();
    // The live session no other held run of this harness has: two held runs side by side each keep their own.
    const live = (await sessionsOf(projectId)).find((each) => ["queued", "running", "waiting"].includes(each.status) && !heldSessions.has(each.runId));
    if (!live) throw new Error("the held run has no live session");
    heldSessions.add(live.runId);
    const session = async (): Promise<AutomationStudioRuntimeSession> => {
      const stored = await lane.service.getRuntimeSession(projectId, live.runId);
      if (!stored) throw new Error("the held run's session is gone");
      return stored;
    };
    const cancel = async (): Promise<void> => {
      await run.stop("Cancelled by the test.");
      release();
      await run.end;
    };
    return { ...run, projectId, session, release, cancel };
  };

  const detailOf = async (projectId: string, runId: string): Promise<AutomationStudioFlowRunDetail | null> => await lane.service.getFlowRunDetail(projectId, runId);
  const datasetsOf = async (projectId: string, runId: string): ReturnType<Datasets["listRunDatasets"]> => await lane.service.runDatasets.listRunDatasets({ projectId, runId });
  const rowsOf = async (projectId: string, runId: string, datasetId: string): ReturnType<Datasets["getRunDatasetPage"]> => await lane.service.runDatasets.getRunDatasetPage({ projectId, runId, datasetId });

  /** A first run that explores and saves the Flow later runs replay: the FluxNode `library.find-loans`, bound to `title`. */
  const learned = async () => await (await start({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } }, script: [findLoans({ $input: "title" }), complete("Found the loans.")] })).end;

  const harness = { ...lane, start, hold, learned, projectIdOf, sessionsOf, detailOf, datasetsOf, rowsOf };
  // The lane's service and FluxNode service are replaced by `restartCore` and `restart`: read them live, never as they were when this was made.
  Object.defineProperties(harness, { service: { get: () => lane.service, enumerable: true }, fluxNodes: { get: () => lane.fluxNodes, enumerable: true } });
  return harness;
}
