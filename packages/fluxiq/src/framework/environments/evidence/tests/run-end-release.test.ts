// What a run's model was shown goes when the run ends: the environment asks
// Core to release a Flow's views at the end of each run that touched them, a
// loop inside a run joins it, and two runs on one Flow at once keep the views
// until the last of them ends. Nothing here counts or waits on a clock.

import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import { automationStudioLlmWithinRun, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { paymentScreen } from "../../tests/made-up-environment.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

function setup() {
  const context = kioskContext();
  context.client.sendView(paymentScreen());
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const release = vi.spyOn(context.views, "release");
  /** Core's opening call of a round: the view, with the ids this run shows. */
  const open = async () => {
    const opened = (await runtime.executeTool({ ...SCOPE, callId: "initial.core.show_more", toolId: "core.show_more", value: {}, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
    return String((opened.evidence as JsonObject).view);
  };
  /** Whether an id the model names now resolves to a node, without acting on it. */
  const resolves = async (id: string) => (await runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: "kiosk.tap", parameters: { target: id }, permission: permitted })).status;
  return { context, release, open, resolves };
}

function idOf(view: string, words: string): string {
  const id = /\[(n[a-z0-9]+)\]/u.exec(view.split("\n").find((line) => line.includes(words)) ?? "")?.[1];
  if (!id) throw new Error(`no id for ${words} in:\n${view}`);
  return id;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("the environment's views over a run", () => {
  it("keeps what a run was shown while the run lasts, and lets it go when the run ends", async () => {
    const { release, open, resolves } = setup();
    const id = await automationStudioLlmWithinRun(async () => {
      const shown = idOf(await open(), "\"Pay\"");
      expect(await resolves(shown)).toBe("resolved");
      expect(release).not.toHaveBeenCalled();
      return shown;
    });
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(SCOPE);
    // A later call starts with nothing shown: the id the ended run showed names nothing now.
    expect(await resolves(id)).toBe("refused");
  });

  it("lets a run's views go when the run ends by throwing", async () => {
    const { release, open } = setup();
    await expect(automationStudioLlmWithinRun(async () => {
      await open();
      throw new Error("the round failed");
    })).rejects.toThrow("the round failed");
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("joins a loop started inside a run to that run, so the inner loop's end releases nothing", async () => {
    const { release, open, resolves } = setup();
    await automationStudioLlmWithinRun(async () => {
      const id = idOf(await open(), "\"Pay\"");
      await automationStudioLlmWithinRun(async () => {
        expect(await resolves(id)).toBe("resolved");
      });
      expect(release).not.toHaveBeenCalled();
      expect(await resolves(id)).toBe("resolved");
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("keeps a Flow's views while another run on the same Flow is still going, and lets them go after the last", async () => {
    const { release, open, resolves } = setup();
    const opened = deferred();
    const firstMayEnd = deferred();
    const firstEnded = deferred();
    let id = "";
    const first = automationStudioLlmWithinRun(async () => {
      id = idOf(await open(), "\"Pay\"");
      opened.resolve();
      await firstMayEnd.promise;
    }).then(() => firstEnded.resolve());
    const second = automationStudioLlmWithinRun(async () => {
      await opened.promise;
      expect(await resolves(id)).toBe("resolved");
      firstMayEnd.resolve();
      await firstEnded.promise;
      expect(release).not.toHaveBeenCalled();
      expect(await resolves(id)).toBe("resolved");
    });
    await Promise.all([first, second]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("releases nothing for a call made outside every run", async () => {
    const { release, open } = setup();
    await open();
    expect(release).not.toHaveBeenCalled();
  });
});
