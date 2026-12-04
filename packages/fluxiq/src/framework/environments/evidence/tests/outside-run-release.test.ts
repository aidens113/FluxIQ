// What a call made outside every run was shown goes when the client session it
// was made with leaves, or, with no one session to keep it for, as soon as the
// call settles. A run's own views are never let go by a session leaving: the
// run's end lets them go. Nothing here counts or waits on a clock.

import type { ClientGatewayEvent } from "@fluxiq/contracts/client-gateway";
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import { automationStudioLlmWithinRun, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { createEnvironmentDispatcher } from "../../dispatch/index.ts";
import { environmentNames } from "../../names/index.ts";
import { fakeKioskClient } from "../../tests/fake-client.ts";
import { kioskEnvironment, paymentScreen } from "../../tests/made-up-environment.ts";
import { EnvironmentViewStore } from "../../views/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions, EnvironmentRunViews } from "../index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

/** The kiosk over a fake client whose session can leave, and whose sessions can be none. */
function setup() {
  const client = fakeKioskClient();
  const listeners = new Set<(event: ClientGatewayEvent) => void>();
  let connected = true;
  const session = client.sessions()[0]!;
  const port = {
    ...client,
    execute: (...sent: Parameters<typeof client.execute>) => client.execute(...sent),
    sessions: () => (connected ? [session] : []),
    onEvent: (handler: (event: ClientGatewayEvent) => void) => {
      listeners.add(handler);
      const stop = client.onEvent(handler);
      return () => {
        listeners.delete(handler);
        stop();
      };
    }
  };
  const environment = kioskEnvironment;
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, port);
  store.listen();
  const views = new EnvironmentRunViews(rules);
  const context = { environment, rules, names, store, port, views, dispatch: createEnvironmentDispatcher({ environment, rules, names, store, port }) };
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(environment));
  const release = vi.spyOn(views, "release");
  client.sendView(paymentScreen());
  const call = async (callId: string) => (await runtime.executeTool({ ...SCOPE, callId, toolId: "core.show_more", value: {}, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
  const leave = (): void => {
    connected = false;
    for (const handler of listeners) handler({ type: "session.disconnected", session } as ClientGatewayEvent);
  };
  /** A call that stays with its client until `answer`. */
  const pending = async () => {
    const id = /\[(n[a-z0-9]+)\]/u.exec(String(((await call("initial.core.show_more")).evidence as JsonObject).view).split("\n").find((line) => line.includes('"Amount"')) ?? "")![1]!;
    let answer = (): void => undefined;
    const sent = new Promise<void>((arrived) => {
      client.execute = async () => {
        arrived();
        await new Promise<void>((done) => { answer = done; });
        return { status: "answered", result: { commandId: "command.1", status: "succeeded", payload: { view: paymentScreen({ payRef: "r-pay-2" }) as unknown as JsonObject } } };
      };
    });
    const ended = runtime.executeTool({ ...SCOPE, callId: "call.1", toolId: "core.run_node", value: { node: "kiosk.tap", parameters: { target: id }, consequences: [] }, permission: permitted });
    await sent;
    return { answer: () => answer(), ended };
  };
  return { release, leave, pending, views, open: async () => String(((await call("initial.core.show_more")).evidence as JsonObject).view), more: async () => await call("model.show_more") };
}

describe("an environment's views shown outside every run", () => {
  it("keeps them while the client session the call was made with stays, and lets them go when it leaves", async () => {
    const { release, leave, open } = setup();
    expect(await open()).toContain("\"Pay\"");
    expect(release).not.toHaveBeenCalled();
    leave();
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(SCOPE);
  });

  it("lets them go as the call settles when there is no one session to keep them for", async () => {
    const { release, leave, more } = setup();
    leave();
    release.mockClear();
    await more();
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(SCOPE);
  });

  it("keeps nothing of a call that was still running when its session left or its run ended", async () => {
    const apart = setup();
    const call = await apart.pending();
    apart.leave();
    expect(apart.release).toHaveBeenCalledTimes(1);
    call.answer();
    await call.ended;
    expect(apart.release).toHaveBeenCalledTimes(2);

    const ran = setup();
    const inRun = await automationStudioLlmWithinRun(async () => await ran.pending());
    expect(ran.release).toHaveBeenCalledTimes(1);
    inRun.answer();
    await inRun.ended;
    expect(ran.release).toHaveBeenCalledTimes(2);
  }, 30_000);

  it("never lets a run's views go because a session left during it: the run's end does", async () => {
    const { release, leave, open } = setup();
    await open();
    await automationStudioLlmWithinRun(async () => {
      await open();
      leave();
      expect(release).not.toHaveBeenCalled();
    });
    expect(release).toHaveBeenCalledTimes(1);
  });
});
