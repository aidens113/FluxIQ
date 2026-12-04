import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayDurableActionResponse } from "../../../client-gateway/index.ts";
import type { EnvironmentClientOutcome } from "./port.ts";

/** What the gateway throws of a command it already has on its way: this one was not sent, and the one that was may act. */
const ALREADY_SENT = "durable_command.already_pending";

/**
 * Hands one command to a gateway and reads what became of it, for both ports.
 * `send` calls the gateway, which either takes the command, and its answer is
 * then waited for, or throws there and then, before anything of it left: a
 * session that is not ready, a gateway that closed, captures it cannot keep. A
 * command not taken is refused before it was sent, so it is made again once the
 * client is there, and nothing holds it (`unclaimed`). What goes wrong once it
 * was taken is thrown on.
 */
export const environmentCommandSend = Object.freeze({
  async plain(send: () => Promise<ClientGatewayActionResult>): Promise<EnvironmentClientOutcome> {
    const taken = take(send);
    return "refused" in taken ? taken.refused : { status: "answered", result: await taken.answer };
  },
  /** A command whose outcome Core's ledger holds. */
  async required(send: () => ClientGatewayDurableActionResponse["result"]): Promise<EnvironmentClientOutcome> {
    const taken = take(send);
    if ("refused" in taken) return taken.refused;
    const durable = await taken.answer;
    if (durable.status === "completed") return { status: "answered", result: durable.result };
    if (durable.status === "refused_unsent") return { status: "refused_unsent", code: durable.refusal.code };
    return { status: "unanswered", code: durable.status };
  }
});

function take<Answer>(send: () => Promise<Answer>): { answer: Promise<Answer> } | { refused: EnvironmentClientOutcome } {
  try {
    return { answer: send() };
  } catch (error) {
    if (error instanceof Error && error.message === ALREADY_SENT) return { refused: { status: "unanswered", code: ALREADY_SENT } };
    return { refused: { status: "refused_unsent", code: "environment.command_not_sent", unclaimed: true } };
  }
}
