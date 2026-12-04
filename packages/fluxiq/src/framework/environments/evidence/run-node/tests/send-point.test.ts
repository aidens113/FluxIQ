// The point a call is sent at: the record of what the task did is asked there,
// once, with the targets found and the call permitted, before anything is sent;
// the targets are found again after it answers; and nothing is sent for a call
// it refuses or whose targets never come. The same for a model's call and for a
// step run again.

import { describe, expect, it, vi } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { automationStudioAttemptActGate, AutomationStudioAttemptActRecord } from "../../../../../runtime/answer-first/act-record/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmActAdmission, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { paymentScreen, receiptScreen } from "../../../tests/made-up-environment.ts";
import type { EnvironmentClientOutcome } from "../../../client/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";
import { savedOn } from "./busy-kiosk.ts";

vi.setConfig({ testTimeout: 60_000 });
type Told = Parameters<AutomationStudioLlmActAdmission>[0];
type Answered = AutomationStudioLlmEvidenceToolExecutionResult & { evidence: JsonObject };
type Path = "live" | "replay";
const PATHS: readonly Path[] = ["live", "replay"];
const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const HELD: AutomationStudioLlmEvidenceToolExecutionResult = { kind: "llm_evidence_tool_execution", evidence: { code: "attempt.act_already_done", words: "held" }, effectApplied: false, targetsUnchanged: true, resultCode: "attempt.act_already_done" };
const done = (view: EnvironmentView = receiptScreen()): EnvironmentClientOutcome => ({ status: "answered", result: { commandId: "command", status: "succeeded", payload: { view: view as unknown as JsonObject } } });

/** The kiosk with everything a call does in the order it does it. */
function kiosk(over: { admit?: () => Awaited<ReturnType<AutomationStudioLlmActAdmission>>; permit?: () => void; outcomes?: readonly EnvironmentClientOutcome[] } = {}) {
  const context = kioskContext();
  const { client } = context;
  const did: string[] = [];
  const told: Told[] = [];
  const asked: Parameters<AutomationStudioActionPermissionCheck>[0][] = [];
  client.execute = async (_sessionId, command) => {
    client.commands.push(structuredClone(command));
    did.push(`send ${command.target?.ref}`);
    const outcomes = over.outcomes ?? [done()];
    return outcomes[Math.min(client.commands.length, outcomes.length) - 1]!;
  };
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  client.sendView(paymentScreen());
  const ids = new Map<string, string>();
  const executed = async (call: { callId: string; toolId: string; value: JsonObject }, admitAct?: AutomationStudioLlmActAdmission) => (await runtime.executeTool({
    ...SCOPE, ...call, ...(admitAct ? { admitAct } : {}),
    permission: async (declaration) => {
      did.push(`permission ${declaration.consequences.join(",")}`);
      asked.push(declaration);
      over.permit?.();
      return { permitted: true };
    }
  })) as Answered;
  const admitAct: AutomationStudioLlmActAdmission = async (act) => {
    did.push("record");
    told.push(structuredClone({ ...act, consequences: [...act.consequences] }));
    return over.admit?.() ?? { admitted: true };
  };
  const value = (path: Path, action: string, text: string, parameters: JsonObject = {}): JsonObject => ({
    node: `kiosk.${action}`, consequences: [], parameters: { target: path === "live" ? ids.get(text)! : savedOn(context, text), ...parameters }, ...(path === "replay" ? { replay: "step" } : {})
  });
  return {
    context, client, did, told, asked, runtime, executed,
    /** Shows the screen to the model, so its ids are the run's. */
    async open() {
      const opened = await executed({ callId: "initial.core.show_more", toolId: "core.show_more", value: {} });
      for (const line of String(opened.evidence.view).split("\n")) {
        const found = /\[(n[a-z0-9]+)\]/u.exec(line)?.[1];
        const text = /"([^"]+)"/u.exec(line)?.[1];
        if (found && text) ids.set(text, found);
      }
    },
    value,
    call: async (path: Path, action: string, text: string, parameters: JsonObject = {}) => await executed({ callId: "call.1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: value(path, action, text, parameters) }, admitAct)
  };
}

describe.each(PATHS)("a call made %s", (path) => {
  it("asks the record once, after permission and before its send, as the step it is saved as", async () => {
    const made = kiosk();
    await made.open();
    const answer = await made.call(path, "pay", "Pay", { amount: 12.5 });
    expect(answer.effectApplied).toBe(true);
    expect(made.did).toEqual(["permission move_money", "record", "send r-pay"]);
    expect(made.told).toEqual([{ parameters: { target: savedOn(made.context, "Pay"), amount: 12.5 }, consequences: ["move_money"] }]);
  });

  it("asks a person with the values it is made with", async () => {
    const made = kiosk();
    await made.open();
    await made.call(path, "pay", "Pay", { amount: 12.5 });
    expect(made.asked).toHaveLength(1);
    expect(JSON.stringify(made.asked[0]!.values)).toContain("12.5");
  });

  it("is judged by the screen it was sent in, not by what changed while the record was asked", async () => {
    const changed = paymentScreen();
    changed.nodes = changed.nodes.map((node) => (node.ref === "r-heading" ? { ...node, attributes: { ...node.attributes, text: "Checkout, 9 minutes left" } } : node));
    const made: ReturnType<typeof kiosk> = kiosk({ outcomes: [done(changed)], admit: () => {
      made.client.sendView(changed);
      return { admitted: true };
    } });
    await made.open();
    expect((await made.call(path, "tap", "Amount")).evidence).toMatchObject({ ok: false, code: "kiosk.tap.no_effect" });
  });

  it("that does not last asks as any other", async () => {
    const made = kiosk();
    await made.open();
    await made.call(path, "tap", "Amount");
    expect(made.did).toEqual(["record", "send r-amount"]);
    expect(made.told[0]!.consequences).toEqual([]);
  });

  it("is asked about by what its target says it does, whatever it declared", async () => {
    const made = kiosk();
    await made.open();
    await made.call(path, "tap", "Send");
    expect(made.did).toEqual(["permission send_or_publish", "record", "send r-send"]);
    expect(made.told[0]!.consequences).toEqual(["send_or_publish"]);
  });

  it("the record refuses is answered as it says, and nothing is sent", async () => {
    const made = kiosk({ admit: () => ({ admitted: false, answer: HELD }) });
    await made.open();
    expect(await made.call(path, "pay", "Pay", { amount: 12.5 })).toEqual(HELD);
    expect(made.did).toEqual(["permission move_money", "record"]);
  });

  it("with a value its action does not take asks nobody, and sends nothing", async () => {
    const made = kiosk();
    await made.open();
    expect(await made.call(path, "pay", "Pay", { amount: "a lot" })).toMatchObject({ effectApplied: false, evidence: { ok: false } });
    expect(made.did).toEqual([]);
  });

  it("whose target never comes asks nothing and sends nothing", async () => {
    const made = kiosk();
    await made.open();
    made.client.sendView(receiptScreen());
    const answer = await made.call(path, "pay", "Pay", { amount: 12.5 });
    expect(answer).toMatchObject({ effectApplied: false, evidence: { ok: false } });
    expect(made.did).toEqual([]);
  });

  it("whose client is away at first is made once it is back, and asks only then", async () => {
    const made = kiosk();
    await made.open();
    const sessions = made.client.sessions;
    made.client.sessions = () => [];
    setTimeout(() => {
      made.client.sessions = sessions;
      made.client.sendView(paymentScreen({ payRef: "r-pay-2" }));
    }, 50);
    expect((await made.call(path, "pay", "Pay", { amount: 12.5 })).effectApplied).toBe(true);
    expect(made.did).toEqual(["permission move_money", "record", "send r-pay-2"]);
  });

  it("finds its targets again after the record answered, and acts on the one it finds", async () => {
    const made: ReturnType<typeof kiosk> = kiosk({ admit: () => {
      made.client.sendView(paymentScreen({ payRef: "r-pay-3" }));
      return { admitted: true };
    } });
    await made.open();
    await made.call(path, "pay", "Pay", { amount: 12.5 });
    expect(made.did).toEqual(["permission move_money", "record", "send r-pay-3"]);
  });

  it("is not sent where what stands there after the record answered is another", async () => {
    const made: ReturnType<typeof kiosk> = kiosk({ admit: () => {
      made.client.sendView(paymentScreen({ payAt: { x: 40, y: 520 }, payPath: "screen/footer/pay", payRef: "r-other" }));
      return { admitted: true };
    } });
    await made.open();
    const answer = await made.call(path, "pay", "Pay", { amount: 12.5 });
    expect(answer).toMatchObject({ effectApplied: false, evidence: { ok: false } });
    expect(made.did).toEqual(["permission move_money", "record"]);
  });

  it("sent again where it was not sent asks the record no second time", async () => {
    const made = kiosk({ outcomes: [{ status: "refused_unsent", code: "gateway.not_ready" }, done()] });
    await made.open();
    expect((await made.call(path, "pay", "Pay", { amount: 12.5 })).effectApplied).toBe(true);
    expect(made.did).toEqual(["permission move_money", "record", "send r-pay", "send r-pay"]);
  });

  it("let onto the record and then not sent leaves nothing on it", async () => {
    const made = kiosk();
    await made.open();
    const record = new AutomationStudioAttemptActRecord({ targets: made.runtime.actTargets!(SCOPE) });
    const asked: string[][] = [];
    const gated = automationStudioAttemptActGate({
      record,
      admitsAtSend: (given: { callId: string; toolId: string; value: JsonObject }) => made.runtime.admitsActsAtSend!(given),
      executeTool: async (given, admitAct) => await made.executed(given, async (act) => {
        const answer = await admitAct!(act);
        asked.push(record.acts().map(({ state }) => state));
        made.client.sendView(receiptScreen());
        return answer;
      })
    });
    const answer = (await gated({ callId: "call.1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: made.value(path, "pay", "Pay", { amount: 12.5 }) })) as Answered;
    expect(answer.effectApplied).toBe(false);
    expect(asked).toEqual([["may_have_landed"]]);
    expect(made.client.commands).toEqual([]);
    expect(record.acts()).toEqual([]);
  });
});

describe("a step run again", () => {
  it("that a person declined says so, as a model's call does", async () => {
    for (const path of PATHS) {
      const made = kiosk();
      await made.open();
      const answer = (await made.runtime.executeTool({ ...SCOPE, callId: "call.1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: made.value(path, "pay", "Pay", { amount: 1 }), permission: async () => ({ permitted: false, missing: ["move_money"], requestId: null, declined: true }) })) as Answered;
      expect(answer.evidence).toMatchObject({ ok: false, code: "permission_required", missing: ["move_money"], declined: true });
      expect(made.did).toEqual([]);
    }
  });
});
