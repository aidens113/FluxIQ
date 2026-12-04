// @fluxiq-test-group real-sql
// What a person is told of a replay whose one act's state already held, through the real service, the real engine and a
// scripted model (t1138). The task's memory decides whether the saved Flow is proven, and the attempt's row carries that
// decision: a never-proven Flow whose replay pressed nothing is not told as ready, and a proven one is. A lending
// library's hold shelf stands in for any control a press flips; none of the Lab's realistic scenarios. Provider-free.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOLD_SHELF, savedStep } from "../../tests/fake-library-engine.ts";
import { laterAttempts } from "../../tests/later-attempts.ts";
import { automationStudioAnswerFirstTaskKey } from "../../task-key/index.ts";
import { automationStudioAnswerFirstStepsDigest } from "../../task-memory/index.ts";
import { automationStudioAnswerFirstOutcomeOfRecord } from "../index.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const TASK = "Keep my loans on the hold shelf.";
/** The switch an earlier attempt saw flip on, and nothing read. */
const STEPS = [savedStep(1, HOLD_SHELF, { control: "Keep on hold" }, { consequences: ["modify_existing"], label: "Keep on hold" })];

/** The task with its Flow kept as `provenWhole` says, and the shelf already as the task asks. */
async function kept(provenWhole: boolean) {
  const lane = await laterAttempts(cleanups);
  lane.target.library.onHold = true;
  await lane.memory.update(lane.projectId, automationStudioAnswerFirstTaskKey({ instructionText: TASK, startLocation: undefined }), (current) => ({
    ...current, flowId: "flow.loans",
    best: { attemptId: "attempt.kept", flowId: "flow.loans", steps: STEPS, stepsDigest: automationStudioAnswerFirstStepsDigest(STEPS), label: "confirmed", provenWhole, stated: [{ step: "saved.1", ensureState: { state: "on" } }], savedAtMs: 1, spend: { calls: 1, usd: 0.01 } }
  }));
  const pressed = () => lane.target.presses.filter((press) => press.node === HOLD_SHELF).length;
  /** One attempt at the task, and what a person is told it left. */
  const told = async () => {
    const { answer } = await lane.attempt({ instruction: TASK, taskProcessing: null, permittedConsequences: ["modify_existing"] });
    const rows = await lane.rows();
    const at = rows.findIndex((row) => row.attempt.attemptId === answer.attempt?.attemptId);
    return { attempt: answer.attempt, row: rows[at], saved: automationStudioAnswerFirstOutcomeOfRecord(rows, at, "flow.loans").saved, best: (await lane.kept(TASK))?.best };
  };
  return { lane, pressed, told };
}

describe("a replay whose one act's state already held", () => {
  it("of a never-proven Flow is achieved and not told as ready, until a run that presses proves it", async () => {
    const { lane, pressed, told } = await kept(false);
    const held = await told();
    expect(held.attempt).toMatchObject({ status: "achieved", path: "run_flow" });
    expect(held.attempt?.liveSteps).toBeGreaterThan(0);
    expect(pressed()).toBe(0);
    expect(held.best).toMatchObject({ provenWhole: false });
    expect(held.row).toMatchObject({ provenWhole: false });
    expect(held.saved).toMatchObject({ state: "partly_works", trust: "unproven" });

    lane.target.library.onHold = false;
    const worked = await told();
    expect(worked.attempt).toMatchObject({ status: "achieved", path: "run_flow" });
    expect(pressed()).toBe(1);
    expect(worked.best).toMatchObject({ provenWhole: true });
    expect(worked.row).toMatchObject({ provenWhole: true });
    expect(worked.saved).toMatchObject({ state: "ready", trust: "provisional" });
  });

  it("of a proven Flow is told as ready", async () => {
    const { pressed, told } = await kept(true);
    const held = await told();
    expect(held.attempt).toMatchObject({ status: "achieved", path: "run_flow" });
    expect(pressed()).toBe(0);
    expect(held.row).toMatchObject({ provenWhole: true });
    expect(held.saved).toMatchObject({ state: "ready", trust: "provisional" });
  });
});
