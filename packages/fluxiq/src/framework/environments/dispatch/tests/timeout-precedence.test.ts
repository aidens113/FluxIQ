// Timeout precedence in `createEnvironmentDispatcher`:
// request.timeoutMs > action.timeoutMs > explicit deadlines.actionTimeoutMs setting > runOverrides.deadlines.actionTimeoutMs > undefined.
import { describe, expect, it } from "vitest";
import { defineEnvironment, environmentNodeId } from "@fluxiq/contracts/environment-nodes";
import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import { z } from "@fluxiq/sdk";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import { runWithAutomationStudioRunSettings } from "../../../../runtime/run-settings/index.ts";
import { environmentNames } from "../../names/index.ts";
import { fakeKioskClient } from "../../tests/fake-client.ts";
import { EnvironmentViewStore } from "../../views/index.ts";
import { createEnvironmentDispatcher } from "../index.ts";

function makeDispatcher(actionTimeoutMs?: number) {
  const environment = defineEnvironment({
    id: "kiosk",
    title: "Ticket kiosk",
    runtime: "kiosk",
    attributes: { role: { weight: 10, showToModel: true }, text: { showToModel: true } },
    identity: { idFrom: ["role", "text"] },
    actions: {
      tap: {
        description: "Tap a control.",
        params: z.object({ target: environmentNodeId() }),
        ...(actionTimeoutMs === undefined ? {} : { timeoutMs: actionTimeoutMs })
      }
    },
    guidance: { instructions: "Tap a control." }
  });
  const client = fakeKioskClient();
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, client);
  store.listen();
  client.sendView({
    settled: true,
    nodes: [{ ref: "r-ok", attributes: { role: "button", text: "OK" }, actions: ["tap"] }]
  });
  return {
    client,
    dispatch: createEnvironmentDispatcher({ environment, rules, names, store, port: client }),
    target: { attributes: { role: "button", text: "OK" } }
  };
}

describe("dispatcher action timeout precedence", () => {
  it("omits timeoutMs when unset anywhere (preserving gateway default)", async () => {
    const { client, dispatch, target } = makeDispatcher();
    const outcome = await dispatch({ outputId: "kiosk.tap", parameters: { target } });
    expect(outcome.status).toBe("succeeded");
    expect(client.commands).toHaveLength(1);
    expect("timeoutMs" in client.commands[0]!).toBe(false);
  });

  it("applies runOverrides.deadlines.actionTimeoutMs when setting, action, and request are unset", async () => {
    const { client, dispatch, target } = makeDispatcher();
    const defaultOnly: ResolvedSettings = { "deadlines.actionTimeoutMs": { value: 30_000, setBy: "default" } };
    await runWithAutomationStudioRunSettings(defaultOnly, async () => {
      await runWithAutomationStudioRunOverrides({ deadlines: { actionTimeoutMs: 42_000 } }, async () => {
        const outcome = await dispatch({ outputId: "kiosk.tap", parameters: { target } });
        expect(outcome.status).toBe("succeeded");
      });
    });
    expect(client.commands[0]?.timeoutMs).toBe(42_000);
  });

  it("prefers explicit deadlines.actionTimeoutMs setting over runOverrides", async () => {
    const { client, dispatch, target } = makeDispatcher();
    const explicit: ResolvedSettings = { "deadlines.actionTimeoutMs": { value: 55_000, setBy: "fluxnode" } };
    await runWithAutomationStudioRunSettings(explicit, async () => {
      await runWithAutomationStudioRunOverrides({ deadlines: { actionTimeoutMs: 42_000 } }, async () => {
        const outcome = await dispatch({ outputId: "kiosk.tap", parameters: { target } });
        expect(outcome.status).toBe("succeeded");
      });
    });
    expect(client.commands[0]?.timeoutMs).toBe(55_000);
  });

  it("prefers action.timeoutMs over explicit setting and runOverrides, and request.timeoutMs over everything", async () => {
    const { client, dispatch, target } = makeDispatcher(75_000);
    const explicit: ResolvedSettings = { "deadlines.actionTimeoutMs": { value: 55_000, setBy: "run" } };
    await runWithAutomationStudioRunSettings(explicit, async () => {
      await runWithAutomationStudioRunOverrides({ deadlines: { actionTimeoutMs: 42_000 } }, async () => {
        await dispatch({ outputId: "kiosk.tap", parameters: { target } });
        await dispatch({ outputId: "kiosk.tap", parameters: { target }, timeoutMs: 18_000 });
      });
    });
    expect(client.commands[0]?.timeoutMs).toBe(75_000);
    expect(client.commands[1]?.timeoutMs).toBe(18_000);
  });
});
