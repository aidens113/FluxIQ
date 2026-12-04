// A test client's link as a client that streams its rows has it: it says in its
// hello that it can, and each read it answers is streamed through Core's own
// gateway under the command's grant, the answer saying only where the rows are.
// Everything else goes by as it is.

import { createHash } from "node:crypto";
import type { ClientGatewayDatasetCaptureAck, ClientGatewayDatasetCaptureGrant, ClientGatewayDatasetCaptureRequest } from "@fluxiq/contracts/client-gateway";
import { CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayConnectionSender } from "../../../../../client-gateway-websocket/src/index.ts";
import type { JsonObject, JsonValue } from "../../../core/index.ts";

type Message = { type: string; payload?: unknown };
type Answer = { commandId: string; payload?: JsonObject };
/** The same sender for a message whose kind is known only as it goes by. */
type Passed = (type: string, payload: unknown) => Promise<void>;
type Request = ClientGatewayDatasetCaptureRequest;
/** A request as it is asked, without the id it is told by. */
type Asked = Request extends infer Each ? (Each extends Request ? Omit<Each, "requestId"> : never) : never;

const digestOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

export function streamingLink(send: ClientGatewayConnectionSender) {
  const grants = new Map<string, ClientGatewayDatasetCaptureGrant>();
  const acks = new Map<string, ClientGatewayDatasetCaptureAck>();
  const pass = send as Passed;
  let requests = 0;
  let streams = 0;
  const ask = async (asked: Asked): Promise<JsonObject> => {
    const requestId = `stream.${(requests += 1)}`;
    await send("client.dataset_capture", { requestId, ...asked });
    const ack = acks.get(requestId);
    if (ack?.ok !== true) throw new Error(`the stream was refused: ${JSON.stringify(ack)}`);
    return ack.result as unknown as JsonObject;
  };
  const streamed = async (answer: Answer): Promise<Answer> => {
    const grant = grants.get(answer.commandId);
    const data = answer.payload?.data as JsonObject | undefined;
    if (grant === undefined || !Array.isArray(data?.rows)) return answer;
    const { rows, ...rest } = data;
    const { commandId } = answer;
    const recordsCapture = await ask({ commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "office.rows", mediaType: "application/json" } });
    const captureId = String(recordsCapture.captureId);
    const parts = (rows as JsonValue[]).map((row) => Buffer.from(JSON.stringify(row), "utf8"));
    for (const [sequence, bytes] of parts.entries()) await ask({ commandId, operation: "append", input: { captureId, sequence, recordIndex: sequence, partIndex: 0, finalPart: true, bytesBase64: bytes.toString("base64"), digest: digestOf(bytes) } });
    const whole = Buffer.concat(parts);
    streams += 1;
    const receipt = await ask({ commandId, operation: "finish", input: { captureId, recordCount: parts.length, byteCount: whole.length, chunkCount: parts.length, digest: digestOf(whole), state: "complete", exclusions: { count: 0, reasons: [] }, issues: [] } });
    return { ...answer, payload: { ...answer.payload, data: { ...rest, recordsCapture }, datasetCaptures: [receipt] } };
  };
  return {
    /** How many answers were streamed. */
    streamed: () => streams,
    /** What the gateway sent, read before its client reads it. */
    heard(message: Message): void {
      if (message.type === "server.dataset_capture_ack") {
        const ack = message.payload as ClientGatewayDatasetCaptureAck;
        acks.set(ack.requestId, ack);
      }
      if (message.type === "server.execute_action") {
        const { commandId, datasetCapture } = message.payload as { commandId: string; datasetCapture?: ClientGatewayDatasetCaptureGrant };
        if (datasetCapture !== undefined) grants.set(commandId, datasetCapture);
      }
    },
    send: (async (type, payload) => {
      if (type === "client.hello") {
        const hello = payload as { capabilities?: unknown[] };
        return await pass(type, { ...hello, capabilities: [...(hello.capabilities ?? []), { id: CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY }] });
      }
      return await pass(type, type === "client.action_result" ? await streamed(payload as Answer) : payload);
    }) satisfies ClientGatewayConnectionSender
  };
}
