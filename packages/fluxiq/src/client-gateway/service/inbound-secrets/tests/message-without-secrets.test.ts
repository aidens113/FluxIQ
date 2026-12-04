// The door's screen of a client's message, whatever client sent it: a value it drops is withheld from the client's own
// words, and from nothing else. Synthetic values only.
import { describe, expect, it } from "vitest";
import type { ClientGatewayClientMessage } from "@fluxiq/contracts/client-gateway";
import { clientGatewayMessageWithoutSecrets } from "../index.ts";

const SECRET = "synthetic-secret-8146";
const node = { ref: "r-code", attributes: { role: "field", text: "Code", value: SECRET }, secret: ["value"] };
const envelope = { id: "m1", protocolVersion: "1.0.0", timestamp: 1 };
const said = (words: string) => ({ message: words, error: words, failure: { category: "action_failed", code: words, retryable: false, expected: words, actual: words } });

describe("clientGatewayMessageWithoutSecrets", () => {
  it("withholds the value from a result's words, in an action result and in a reconcile answer's kept result", () => {
    const words = `kept ${SECRET} here`;
    const result = { commandId: "c1", status: "failed", ...said(words), payload: { view: { settled: true, nodes: [node] } } };
    for (const message of [
      { ...envelope, type: "client.action_result", payload: result },
      { ...envelope, type: "client.reconcile_result", payload: { commandId: "c1", state: "landed", result } }
    ] as ClientGatewayClientMessage[]) {
      const screened = JSON.stringify(clientGatewayMessageWithoutSecrets(message));
      expect(screened).not.toContain(SECRET);
      expect(screened.split("kept [withheld] here")).toHaveLength(6);
    }
  });

  it("withholds it from an error's words", () => {
    const message = { ...envelope, type: "client.error", payload: { message: `no ${SECRET}`, code: `code.${SECRET}`, metadata: { node } } } as ClientGatewayClientMessage;
    expect(clientGatewayMessageWithoutSecrets(message).payload).toMatchObject({ message: "no [withheld]", code: "code.[withheld]", metadata: { node: { attributes: { role: "field", text: "Code" } } } });
  });

  it("keeps what the client captured as it came, and words that repeat no secret, and a message with no secret as itself", () => {
    const result = { commandId: "c1", status: "succeeded", message: "Read 2 rows.", payload: { view: { settled: true, nodes: [node] }, data: { note: "Code" } } };
    const screened = clientGatewayMessageWithoutSecrets({ ...envelope, type: "client.action_result", payload: result } as ClientGatewayClientMessage);
    expect(screened.payload).toEqual({ ...result, payload: { view: { settled: true, nodes: [{ ...node, attributes: { role: "field", text: "Code" } }] }, data: { note: "Code" } } });
    const plain = { ...envelope, type: "client.action_result", payload: { commandId: "c1", status: "failed", message: SECRET } } as ClientGatewayClientMessage;
    expect(clientGatewayMessageWithoutSecrets(plain)).toBe(plain);
  });
});
