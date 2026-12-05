// @fluxiq-test-group real-sql
// The completion carries the task's processing declaration (t1144), on the real service with a scripted model and the lending
// library (`./library-lane.ts`). Before it, an action-only exploration spent two calls on saying so (the completion was refused,
// `core.set_result_processing` called, the completion made again), and a run in its wrap-up, where no tool runs, could never
// declare and so never finish: Core asked for the one call it withheld.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { complete, LOOK_TOOL, RENEW_CARD, runNode, toolCall } from "../../answer-first/tests/fake-library.ts";
import { findLoansSpec, fluxNodeLane } from "./library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const renewSpec = (options: JsonObject) => findLoansSpec({ name: "library.renew-card-declared", goal: "Renew my card.", inputs: undefined, outputs: undefined, hasCheck: false, options, scope: { acts: ["change"] } });
const renew = runNode("renew", RENEW_CARD, { control: "card" }, ["modify_existing"], { add: true });
/** A completion that declares the task as action only, as the schema asks. */
const completeDeclaring = (summary: string, processing: JsonObject): JsonObject => ({ ...complete(summary), processing });
const NO_DATA: JsonObject = { process: null, why: "The task renews a card and asks for no data." };
/** What the model was last shown: the newest evidence entries of its last request, for a failed expectation to show. */
const lastShown = (run: { decisions: readonly { context?: unknown }[] }): string => JSON.stringify(((run.decisions.at(-1)?.context as { evidenceLoop?: { evidence?: unknown[] } } | undefined)?.evidenceLoop?.evidence ?? []).slice(-3)).slice(0, 2500);
const told = (run: { decisions: readonly { context?: unknown }[]; result: { status: string }; events?: readonly unknown[] }): string => `${run.result.status}, ${run.decisions.length} decisions, ${(run as { asked?: readonly { taskKind?: string }[] }).asked?.map((request) => request.taskKind).join("/")}, last shown ${lastShown(run)}; events ${JSON.stringify((run.events ?? []).slice(0, 12).map((event) => JSON.stringify(event).slice(0, 260)))}`;

describe("a completion that carries the processing declaration", () => {
  it("(a) finishes an action-only exploration on its one completion, with no refusal and no tool call to declare", async () => {
    const lane = await fluxNodeLane(cleanups);
    const ran = await lane.run({ spec: renewSpec({ judge: "off" }), inputs: {} }, { script: [renew, completeDeclaring("Renewed.", NO_DATA)] });
    expect(ran.result, told(ran)).toMatchObject({ status: "achieved", path: "explored" });
    expect(ran.decisions).toHaveLength(2);
    // Nothing was refused: no completion check entry was ever shown to the model.
    expect(lastShown(ran)).not.toContain("processing_declaration_missing");
  });

  it("(b) finishes a run that reaches its wrap-up undeclared, where the declaring tool is not offered", async () => {
    const lane = await fluxNodeLane(cleanups);
    // The purse leaves the third decision only the wrap-up, where no tool runs (`runtime/llm/loop-budget.ts`): the model has
    // declared nothing, and the call the old refusal pointed at is answered as not offered there.
    const ran = await lane.run({ spec: renewSpec({ judge: "off", budgetUsd: 0.004 }), inputs: {} }, { script: [
      renew,
      toolCall("look", LOOK_TOOL, {}),
      completeDeclaring("Renewed.", NO_DATA)
    ] });
    expect(JSON.stringify(ran.decisions[2]?.context), told(ran)).toContain("no tool runs now");
    expect(ran.result, told(ran)).toMatchObject({ status: "achieved" });
  });

  it("(d) refuses a declaration the tool would refuse, with the tool's reason, and accepts the corrected one on the next completion", async () => {
    const lane = await fluxNodeLane(cleanups);
    const ran = await lane.run({ spec: renewSpec({ judge: "off" }), inputs: {} }, { script: [
      renew,
      // Data processing over rows nothing has retained: the tool's own refusal.
      completeDeclaring("Renewed.", { process: {}, why: "A guess." }),
      completeDeclaring("Renewed.", NO_DATA)
    ] });
    expect(ran.result, told(ran)).toMatchObject({ status: "achieved" });
    const shown = JSON.stringify(ran.decisions.at(-1));
    expect(shown).toContain("The processing in this completion was not set.");
    expect(shown).toContain("result_processing.invalid");
  });
});
