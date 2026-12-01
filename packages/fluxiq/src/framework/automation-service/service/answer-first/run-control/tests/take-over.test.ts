// @fluxiq-test-group real-sql
// Take over and hand back on a live attempt, through the real service and a FluxNode's own control (t1114 B10c): the
// attempt opens its run on the service's run control, a FluxNode finds it by its activity, a take over holds the
// attempt before its next call to the target, and a hand back lets it go on to its result. Provider-free: the model
// and the judge are scripts. A lending library is none of the Lab's realistic scenarios.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationStudioService } from "../../../../service.ts";
import { automationStudioActivityHub } from "../../../../../../runtime/activity/index.ts";
import { fluxNodeRunControl, fluxNodeSessionRuns } from "../../../fluxnode/run-control/index.ts";
import { complete, fakeLibrary, READ_LOANS, RENEW_CARD, runNode, scriptedAttempt } from "../../tests/fake-library.ts";

vi.setConfig({ testTimeout: 120_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

type FluxNodeLike = Parameters<typeof fluxNodeRunControl>[1];

describe("a person takes over a live attempt", () => {
  it("holds it before its next call to the target, and hands it back to reach its result", async () => {
    let service: AutomationStudioService | undefined;
    // What a FluxNode run holds of the attempt: the sessions it works under, found by their activity.
    const fluxRun = { result: undefined, target: { projectId: "", flowId: "" }, sessionRunIds: [] as string[] } as unknown as FluxNodeLike & { target: { projectId: string; flowId: string }; sessionRunIds: string[] };
    const seen: { tookOver?: unknown; heldAt?: number; snapshot?: unknown; handedBack?: unknown; callsWhenHandedBack?: number } = {};
    let handedBack: Promise<void> | undefined;
    let decisions = 0;
    const library = fakeLibrary();
    // Calls that reached the target, the free look aside.
    const sent = (): number => library.calls.filter((call) => call.toolId !== "library.look").length;
    const attempt = await scriptedAttempt({
      library,
      instruction: "Renew the card on my library account and list every loan.",
      taskProcessing: { process: {} },
      permittedConsequences: ["modify_existing"],
      script: [runNode("read", READ_LOANS, {}, [], { add: true }), runNode("card", RENEW_CARD, {}, ["modify_existing"], { add: true }), complete("Listed the loans and renewed the card.")],
      before: (made, ids) => {
        service = made;
        fluxRun.target.projectId = ids.projectId;
        fluxRun.target.flowId = ids.flowId;
        const stop = fluxNodeSessionRuns(fluxRun as unknown as Parameters<typeof fluxNodeSessionRuns>[0], ids);
        cleanups.push(async () => stop());
      },
      wrapProvider: (provider) => ({
        ...provider,
        runTask: async (request, execution) => {
          const answer = await provider.runTask(request, execution);
          if (request.taskKind !== "evidence_tool_decision" || request.metadata?.source === "instructionAuthority") return answer;
          decisions += 1;
          // As the model answers its second decision (the press), the person takes over: the press waits for them.
          if (decisions === 2) {
            // Handed back as soon as the attempt says it is held: no clock decides when.
            handedBack = new Promise((resolve) => {
              const stop = automationStudioActivityHub.subscribe((event) => {
                if (event.subject.projectId !== fluxRun.target.projectId || event.phase !== "paused") return;
                stop();
                const live = fluxRun.sessionRunIds.at(-1)!;
                seen.snapshot = service!.runControl.snapshot(fluxRun.target.projectId, live);
                seen.callsWhenHandedBack = sent();
                void fluxNodeRunControl(service!, fluxRun, { action: "hand_back" }).then((refusal) => {
                  seen.handedBack = refusal;
                  resolve();
                });
              });
            });
            seen.tookOver = await fluxNodeRunControl(service!, fluxRun, { action: "take_over" });
          }
          return answer;
        }
      })
    }, cleanups);
    await handedBack;
    expect(seen.tookOver).toBeUndefined();
    // Held at the press, with the person holding it: only the read had gone out.
    expect(seen.snapshot).toMatchObject({ state: "paused", holder: "person" });
    expect(seen.callsWhenHandedBack).toBe(1);
    expect(seen.handedBack).toBeUndefined();
    // Handed back, it went on to its result, and the press went out once.
    expect(attempt.answered).toMatchObject({ status: "answered", attempt: { status: "achieved" } });
    expect(library.renewals).toEqual({ card: 1 });
    // The attempt's run is closed with it: nothing is left to hold.
    expect(service!.runControl.snapshot(fluxRun.target.projectId, fluxRun.sessionRunIds.at(-1)!)).toBeNull();
  });
});
