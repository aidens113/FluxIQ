// What a required command's outcome reads as, over both ports an environment's
// client is reached through.

import { describe, expect, it } from "vitest";
import type { ClientGatewayCommandContext } from "../../../../client-gateway/index.ts";
import type { FluxIQ } from "../../../../index.ts";
import { environmentClientPort, environmentGatewayPort, type EnvironmentClientPort } from "../index.ts";

const COMMAND = { actionType: "kiosk.press", lasting: true };
const OUTCOMES = [
  [{ status: "refused_unsent", refusal: { code: "timeout_before_send" } }, { status: "refused_unsent", code: "timeout_before_send" }],
  [{ status: "outcome_unknown" }, { status: "unanswered", code: "outcome_unknown" }],
  [{ status: "completed", result: { commandId: "command.1", status: "succeeded" } }, { status: "answered", result: { commandId: "command.1", status: "succeeded" } }]
] as const;

/** Both ports, over a gateway whose required commands come to this; they read nothing else of it. */
function ports(durable: unknown, sent: unknown[]): EnvironmentClientPort[] {
  const own = { snapshot: () => ({ sessions: [] }), onEvent: () => () => undefined, executeAction: (_session: string, command: unknown) => (sent.push(command), { result: Promise.resolve(durable) }) };
  const studio = { programs: { clientGateway: own, automationStudioClientGateway: { executeAction: async (_session: string, command: unknown) => (sent.push(command), durable) } } };
  return [environmentGatewayPort(own as unknown as Parameters<typeof environmentGatewayPort>[0]), environmentClientPort(studio as unknown as FluxIQ)];
}

/** Both ports, over a gateway that throws this before it takes a command. */
function refusing(error: Error): EnvironmentClientPort[] {
  const executeAction = (): never => { throw error; };
  const own = { snapshot: () => ({ sessions: [] }), onEvent: () => () => undefined, executeAction };
  const studio = { programs: { clientGateway: own, automationStudioClientGateway: { executeAction } } };
  return [environmentGatewayPort(own as unknown as Parameters<typeof environmentGatewayPort>[0]), environmentClientPort(studio as unknown as FluxIQ)];
}

describe("an environment's client ports", () => {
  it("say a command the gateway did not take was refused before it was sent, and that nothing holds it", async () => {
    for (const required of [undefined, { context: {} as ClientGatewayCommandContext }]) {
      for (const port of refusing(new Error("client_gateway.session_not_ready"))) expect(await port.execute("session.1", COMMAND, required)).toEqual({ status: "refused_unsent", code: "environment.command_not_sent", unclaimed: true });
    }
  });

  it("never say so of a command that is on its way already", async () => {
    for (const port of refusing(new Error("durable_command.already_pending"))) expect(await port.execute("session.1", COMMAND, { context: {} as ClientGatewayCommandContext })).toEqual({ status: "unanswered", code: "durable_command.already_pending" });
  });

  it("throw on what goes wrong once the gateway took it, since it may have been sent", async () => {
    const lost = { result: Promise.reject(new Error("lost")) };
    lost.result.catch(() => undefined);
    const own = { snapshot: () => ({ sessions: [] }), onEvent: () => () => undefined, executeAction: () => lost };
    await expect(environmentGatewayPort(own as unknown as Parameters<typeof environmentGatewayPort>[0]).execute("session.1", COMMAND)).rejects.toThrow("lost");
  });


  it.each(OUTCOMES)("say a required command that was %j came to %j, and send it as it is", async (durable, outcome) => {
    const sent: unknown[] = [];
    for (const port of ports(durable, sent)) expect(await port.execute("session.1", COMMAND, { context: {} as ClientGatewayCommandContext })).toEqual(outcome);
    expect(sent).toEqual([COMMAND, COMMAND]);
  });
});
