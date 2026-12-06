// A build that was told where its Flow starts: nothing but a move runs until a step
// of its own stands there, it is remembered for the run and no longer, and an
// environment that cannot tell a start is left as it was.

import { describe, expect, it } from "vitest";
import { defineEnvironment, type Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import { automationStudioLlmWithinRun, runWithAutomationStudioEvidenceBuildScope } from "../../../../../runtime/llm/index.ts";
import { lockerEnvironment, lockers, lockerScreen } from "./parcel-lockers.ts";

const START = "main";
const WAITS = "environment.start_not_reached";

function setup(environment?: Environment) {
  const made = lockers(environment);
  // Every act shows on the screen: the basket counts each one.
  let screen = START;
  made.client.answer = (command) => {
    if (command.actionType === "lockers.go") screen = String(command.parameters!.screen);
    return { status: "succeeded", payload: { view: lockerScreen({ screen, held: 2 + made.client.commands.length }) as unknown as JsonObject } };
  };
  return made;
}

describe("a build told its start", () => {
  it("is refused every act and read, even standing there, until a step of its own went there", async () => {
    const { client, look, idOf, run } = setup();
    client.sendView(lockerScreen());
    await automationStudioLlmWithinRun(async () => {
      const release = idOf(await look(), '"Release"');
      const refused = await run("press", { target: release }, { consequences: [] }, START);
      expect(refused).toMatchObject({ resultCode: WAITS, effectApplied: false });
      expect(JSON.stringify(refused.evidence)).toContain(START);
      expect((await run("inspect", { target: release }, {}, START)).resultCode).toBe(WAITS);
      expect((await run("go", { screen: START }, { consequences: ["send_or_publish"] }, START)).resultCode).toBe(WAITS);
      expect(client.commands).toEqual([]);

      expect((await run("go", { screen: "help" }, {}, START)).resultCode).toBe("lockers.go.done");
      expect((await run("press", { target: idOf(await look(), '"Release"') }, { consequences: [] }, START)).resultCode).toBe(WAITS);
      expect((await run("go", { screen: START }, {}, START)).resultCode).toBe("lockers.go.done");
      expect((await run("press", { target: idOf(await look(), '"Release"') }, { consequences: [] }, START)).resultCode).toBe("lockers.press.done");
    });
  });

  it("stays let by for the rest of its run wherever the view goes, and starts again in the next run", async () => {
    const { client, look, idOf, run } = setup();
    client.sendView(lockerScreen({ screen: "help" }));
    const press = async () => (await run("press", { target: idOf(await look(), '"Release"') }, { consequences: [] }, START)).resultCode;
    await automationStudioLlmWithinRun(async () => {
      await run("go", { screen: START }, {}, START);
      await run("go", { screen: "help" }, {}, START);
      expect(await press()).toBe("lockers.press.done");
    });
    await automationStudioLlmWithinRun(async () => {
      expect(await press()).toBe(WAITS);
    });
  });

  it("that already stands there has reached it once a step of its own went there", async () => {
    const { client, look, idOf, run } = setup();
    client.sendView(lockerScreen());
    await automationStudioLlmWithinRun(async () => {
      await run("go", { screen: START }, {}, START);
      expect((await run("press", { target: idOf(await look(), '"Release"') }, { consequences: [] }, START)).resultCode).toBe("lockers.press.done");
    });
  });

  it("may start with a step run again", async () => {
    const { client, look, idOf, run } = setup();
    client.sendView(lockerScreen({ screen: "help" }));
    await automationStudioLlmWithinRun(async () => {
      expect((await run("go", { screen: START }, { replay: "step", consequences: [] }, START)).resultCode).toBe("core.replay.replayed");
      expect((await run("press", { target: idOf(await look(), '"Release"') }, { consequences: [] }, START)).resultCode).toBe("lockers.press.done");
    });
  });

  it("refuses an unsettled screen after start as not settled, never as not at start; before start it still asks for start", async () => {
    const { client, look, idOf, run } = setup();
    client.sendView(lockerScreen());
    await automationStudioLlmWithinRun(async () => {
      const release = idOf(await look(), '"Release"');
      client.sendView({ ...lockerScreen(), settled: false });
      const beforeStart = await run("press", { target: release }, { consequences: [] }, START);
      expect(beforeStart).toMatchObject({ resultCode: WAITS, effectApplied: false });
      expect(client.commands).toEqual([]);

      client.sendView(lockerScreen());
      expect((await run("go", { screen: START }, {}, START)).resultCode).toBe("lockers.go.done");
      client.commands.length = 0;

      client.sendView({ ...lockerScreen(), settled: false });
      const afterStart = await run("press", { target: release }, { consequences: [] }, START);
      expect(afterStart).toMatchObject({ resultCode: "environment.view_not_settled", effectApplied: false });
      expect(JSON.stringify(afterStart.evidence)).not.toContain(WAITS);
      expect(client.commands).toEqual([]);
    });
  }, 20_000);

  it("lets Core's own move pass without waiting for a step to reach start", async () => {
    const { client, look, idOf, run } = setup();
    client.sendView(lockerScreen());
    await automationStudioLlmWithinRun(async () => {
      const release = idOf(await look(), '"Release"');
      const answer = await runWithAutomationStudioEvidenceBuildScope(
        { projectId: "project.lockers", flowId: "flow.lockers", buildId: "build.1", move: "core" },
        () => run("press", { target: release }, { consequences: [] }, START)
      );
      expect(answer.resultCode).toBe("lockers.press.done");
    });
  });
});

describe("an environment or a build with nothing to hold to", () => {
  it("is as it was: no start told, or no way to tell one", async () => {
    const { atStart: _unsaid, ...scope } = lockerEnvironment.scope!;
    for (const [environment, start] of [[undefined, undefined], [defineEnvironment({ ...lockerEnvironment, scope }), START]] as const) {
      const { client, look, idOf, run } = setup(environment);
      client.sendView(lockerScreen());
      await automationStudioLlmWithinRun(async () => {
        expect((await run("press", { target: idOf(await look(), '"Release"') }, { consequences: [] }, start)).resultCode).toBe("lockers.press.done");
      });
    }
  });
});
