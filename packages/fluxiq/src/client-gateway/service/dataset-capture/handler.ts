import { CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY, CLIENT_GATEWAY_DATASET_CAPTURE_CHUNK_BYTES, type ClientGatewayActionResult, type ClientGatewayDatasetCaptureAck, type ClientGatewayDatasetCaptureGrant, type ClientGatewayDatasetCaptureRequest, type ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef } from "@fluxiq/contracts/records";
import { createHash } from "node:crypto";
import type { ClientGatewayCommandContext } from "../command-ledger/index.ts";
import type { ClientGatewayDatasetCaptureLease, ClientGatewayDatasetCapturePorts, ClientGatewayDatasetCaptureScope } from "./ports.ts";
import { readClientGatewayDatasetCaptureRequest } from "./request.ts";

type Held = { scope: ClientGatewayDatasetCaptureScope; grant: ClientGatewayDatasetCaptureGrant; closed: boolean; turn: Promise<unknown>; closing?: Promise<void>; lease?: ClientGatewayDatasetCaptureLease; requests: Map<string, string>; begins: Map<string, { digest: string; ref: AutomationStudioDatasetCaptureRef }>; captures: Map<string, AutomationStudioDatasetCaptureReceipt | undefined>; terminal: Map<string, { digest: string; operation: "finish" | "fail"; receipt: AutomationStudioDatasetCaptureReceipt }> };
type Refusal = Extract<ClientGatewayDatasetCaptureAck, { ok: false }>["code"];

/** Private acknowledged transport, authorized only by issued outstanding commands. */
export class ClientGatewayDatasetCaptureHandler {
  private readonly commands = new Map<string, Held>();
  constructor(private readonly ports: { storage?: ClientGatewayDatasetCapturePorts; outstanding(commandId: string, sessionId: string): boolean }) {}

  issue(session: ClientGatewaySession, commandId: string, context?: ClientGatewayCommandContext, required = false): ClientGatewayDatasetCaptureGrant | undefined {
    if (this.commands.has(commandId)) throw new Error("capture.conflict");
    const owner = this.ports.storage?.owner({ commandId, ...(context ? { context } : {}) });
    if (!owner) {
      if (required) throw new Error("capture.not_authorized");
      return undefined;
    }
    required ||= owner.required === true;
    if (this.ports.storage?.available?.() === false) {
      if (required) throw new Error("capture.storage_failed");
      return undefined;
    }
    if (!/^[A-Za-z0-9._:-]{1,200}$/u.test(owner.projectId) || [owner.runId, owner.nodeId, owner.attemptId].some((id) => id !== undefined && !/^[A-Za-z0-9._:-]{1,200}$/u.test(id))) throw new Error("capture.not_authorized");
    if (!session.capabilities.some((capability) => capability.id === CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY)) {
      if (required) throw new Error("capture.unsupported");
      return undefined;
    }
    const scope = Object.freeze({ ...owner, commandId, sessionId: session.sessionId, clientId: session.clientId });
    // A name of its own, the same each time: a replay gives the command another id, and what was streamed under it keeps its name.
    const named = `dataset.${createHash("sha256").update(commandId).digest("hex").slice(0, 32)}`;
    const grant: ClientGatewayDatasetCaptureGrant = { version: 1, datasetId: named, sourceKey: named, chunkBytes: CLIENT_GATEWAY_DATASET_CAPTURE_CHUNK_BYTES, required };
    this.commands.set(commandId, { scope, grant, closed: false, turn: Promise.resolve(), requests: new Map(), begins: new Map(), captures: new Map(), terminal: new Map() });
    return grant;
  }

  async handle(sessionId: string, clientId: string, value: unknown): Promise<ClientGatewayDatasetCaptureAck> {
    const request = readClientGatewayDatasetCaptureRequest(value);
    if (!request) return invalid(value);
    const held = this.commands.get(request.commandId);
    const alive = () => held !== undefined && !held.closed && held.scope.sessionId === sessionId && held.scope.clientId === clientId && this.ports.outstanding(request.commandId, sessionId);
    if (!alive() || !held) return refused(request, "capture.not_authorized");
    const operation = held.turn.then(async () => {
      if (!alive()) return refused(request, "capture.command_closed");
      try {
        const result = await this.write(held, request);
        return alive() ? result : refused(request, "capture.command_closed");
      } catch (error) { return refused(request, refusalCode(error)); }
    });
    held.turn = operation;
    return operation;
  }

  async settled(commandId: string, result: ClientGatewayActionResult): Promise<ClientGatewayActionResult> {
    const held = this.commands.get(commandId);
    const finished = held !== undefined && held.captures.size > 0 && [...held.captures.values()].every((receipt) => receipt?.state === "complete" || receipt?.state === "incomplete");
    const requires = held?.grant.required === true;
    const claimed = result.payload?.datasetCaptures;
    let code: string | undefined;
    try { await this.releaseGrants(commandId); } catch { code = "capture.storage_failed"; }
    let recorded: AutomationStudioDatasetCaptureReceipt[] | undefined;
    try { recorded = claimed === undefined || held ? undefined : await this.recorded(claimed); } catch { code = "capture.storage_failed"; }
    const receipts = recorded ?? [...held?.captures.values() ?? []].filter((receipt): receipt is AutomationStudioDatasetCaptureReceipt => receipt !== undefined);
    if (claimed !== undefined && ((!held && !recorded) || !sameReceipts(claimed, receipts))) code ??= "capture.receipt_not_authorized";
    if (!code && requires && result.status === "succeeded" && !finished) code = "capture.required_not_finished";
    if (!held && claimed === undefined && !code) return result;
    const verified: ClientGatewayActionResult = { ...result };
    const payload = { ...result.payload };
    delete payload.datasetCaptures;
    if (receipts.length) payload.datasetCaptures = receipts;
    if (Object.keys(payload).length) verified.payload = payload;
    else delete verified.payload;
    if (code) {
      // Core's word on the rows, not the client's on the act: a client that said it was done did not say it did nothing.
      if (result.status === "succeeded") delete verified.failure;
      verified.status = "failed";
      verified.message = "Source capture could not be verified for this command.";
      verified.error = code;
    }
    return verified;
  }

  async releaseSessionGrants(sessionId: string): Promise<void> {
    await Promise.all([...this.commands].filter(([, held]) => held.scope.sessionId === sessionId).map(([commandId]) => this.releaseGrants(commandId)));
  }

  async releaseGrants(commandId?: string): Promise<void> {
    if (commandId === undefined) {
      await Promise.all([...this.commands.keys()].map((id) => this.releaseGrants(id)));
      return;
    }
    const held = this.commands.get(commandId);
    if (!held) return;
    if (held.closing) return held.closing;
    held.closed = true;
    held.closing = (async () => {
      await held.turn;
      try {
        for (const [captureId, receipt] of held.captures) if (!receipt) {
          try {
            const failed = await held.lease?.writer.fail({ captureId, issue: "capture.interrupted" });
            if (failed) held.captures.set(captureId, failed);
          }
          catch { /* best-effort: committed parts remain unfinished if storage cannot record interruption; no success is issued. */ }
        }
      } finally { try { await held.lease?.close(); } finally { this.commands.delete(commandId); } }
    })();
    return held.closing;
  }

  /** The host's own receipts of the captures a recorded answer names, each one of them or none at all (`ClientGatewayDatasetCapturePorts.recorded`). */
  private async recorded(claimed: unknown): Promise<AutomationStudioDatasetCaptureReceipt[] | undefined> {
    const storage = this.ports.storage;
    if (storage?.recorded === undefined || !Array.isArray(claimed)) return undefined;
    const receipts: AutomationStudioDatasetCaptureReceipt[] = [];
    for (const receipt of claimed as unknown[]) {
      const captureId = typeof receipt === "object" && receipt !== null ? (receipt as Record<string, unknown>).captureId : undefined;
      const actual = typeof captureId === "string" ? await storage.recorded(captureId) : null;
      if (actual === null) return undefined;
      receipts.push(actual);
    }
    return receipts;
  }

  private async write(held: Held, request: ClientGatewayDatasetCaptureRequest): Promise<ClientGatewayDatasetCaptureAck> {
    const digest = requestDigest(request);
    const previousRequest = held.requests.get(request.requestId);
    if (previousRequest !== undefined && previousRequest !== digest) return refused(request, "capture.conflict");
    held.requests.set(request.requestId, digest);
    if (request.operation === "begin") {
      if (request.input.datasetId !== held.grant.datasetId || request.input.sourceKey !== held.grant.sourceKey) return refused(request, "capture.not_authorized");
      const previous = held.begins.get(request.requestId);
      if (previous) return previous.digest === digest ? { ...requestIds(request), ok: true, operation: "begin", result: previous.ref } : refused(request, "capture.conflict");
      held.lease ??= await this.ports.storage!.open(held.scope);
      if (held.closed || !this.ports.outstanding(request.commandId, held.scope.sessionId)) throw new Error("capture.command_closed");
      const ref = await held.lease.writer.begin(request.input);
      held.begins.set(request.requestId, { digest, ref });
      held.captures.set(ref.captureId, undefined);
      return { ...requestIds(request), ok: true, operation: "begin", result: ref };
    }
    if (!held.lease || !held.captures.has(request.input.captureId)) return refused(request, "capture.not_authorized");
    if (request.operation === "append") {
      if (held.terminal.has(request.input.captureId)) return refused(request, "capture.conflict");
      return { ...requestIds(request), ok: true, operation: "append", result: await held.lease.writer.append(request.input) };
    }
    const terminal = held.terminal.get(request.input.captureId);
    if (terminal) return terminal.operation === request.operation && terminal.digest === digest ? { ...requestIds(request), ok: true, operation: request.operation, result: terminal.receipt } : refused(request, "capture.conflict");
    const result = request.operation === "finish" ? await held.lease.writer.finish(request.input) : await held.lease.writer.fail(request.input);
    held.captures.set(request.input.captureId, result);
    held.terminal.set(request.input.captureId, { digest, operation: request.operation, receipt: result });
    return { ...requestIds(request), ok: true, operation: request.operation, result };
  }
}

function requestIds(request: ClientGatewayDatasetCaptureRequest) { return { requestId: request.requestId, commandId: request.commandId }; }
function requestDigest(request: ClientGatewayDatasetCaptureRequest): string {
  let fields: unknown[];
  if (request.operation === "begin") fields = [request.input.datasetId, request.input.sourceKey, request.input.schemaKey, request.input.mediaType];
  else if (request.operation === "append") fields = [request.input.captureId, request.input.sequence, request.input.recordIndex, request.input.partIndex, request.input.finalPart, request.input.bytesBase64, request.input.digest];
  else if (request.operation === "fail") fields = [request.input.captureId, request.input.issue];
  else fields = [request.input.captureId, request.input.recordCount, request.input.byteCount, request.input.chunkCount, request.input.digest, request.input.state, request.input.exclusions.count, request.input.exclusions.reasons, request.input.issues];
  return createHash("sha256").update(JSON.stringify([request.operation, ...fields])).digest("hex");
}
function refused(request: ClientGatewayDatasetCaptureRequest, code: Refusal): ClientGatewayDatasetCaptureAck { return { ...requestIds(request), ok: false, operation: request.operation, code }; }
function invalid(value: unknown): ClientGatewayDatasetCaptureAck {
  const fields = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) ? value : "";
  const operation = fields.operation === "append" || fields.operation === "finish" || fields.operation === "fail" ? fields.operation : "begin";
  return { requestId: id(fields.requestId), commandId: id(fields.commandId), operation, ok: false, code: "capture.invalid_request" };
}
function refusalCode(error: unknown): Refusal {
  const code = error instanceof Error ? error.message : "";
  if (code === "capture.command_closed") return code;
  if (code === "capture.storage_failed") return code;
  if (code.includes("conflict") || code === "capture.immutable") return "capture.conflict";
  return code.startsWith("capture.") ? "capture.invalid_chunk" : "capture.storage_failed";
}

function sameReceipt(value: unknown, receipt: AutomationStudioDatasetCaptureReceipt): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const claimed = value as Record<string, unknown>;
  if (Object.keys(claimed).length !== Object.keys(receipt).length || Object.keys(claimed).some((key) => !Object.hasOwn(receipt, key))) return false;
  const exclusions = claimed.exclusions;
  if (typeof exclusions !== "object" || exclusions === null || Array.isArray(exclusions) || Object.keys(exclusions).length !== 2 || !Object.hasOwn(exclusions, "count") || !Object.hasOwn(exclusions, "reasons")) return false;
  const coverage = exclusions as { count: unknown; reasons: unknown };
  const claim = [claimed.version, claimed.captureId, claimed.datasetId, claimed.state, claimed.recordCount, claimed.byteCount, claimed.chunkCount, claimed.digest, coverage.count, coverage.reasons, claimed.issues];
  const actual = [receipt.version, receipt.captureId, receipt.datasetId, receipt.state, receipt.recordCount, receipt.byteCount, receipt.chunkCount, receipt.digest, receipt.exclusions.count, receipt.exclusions.reasons, receipt.issues];
  try { return JSON.stringify(claim) === JSON.stringify(actual); } catch { return false; }
}

function sameReceipts(value: unknown, receipts: AutomationStudioDatasetCaptureReceipt[]): boolean {
  if (!Array.isArray(value) || value.length !== receipts.length) return false;
  const claimed = new Map<string, unknown>();
  for (const receipt of value) {
    if (typeof receipt !== "object" || receipt === null || Array.isArray(receipt) || typeof receipt.captureId !== "string" || claimed.has(receipt.captureId)) return false;
    claimed.set(receipt.captureId, receipt);
  }
  return receipts.every((receipt) => sameReceipt(claimed.get(receipt.captureId), receipt));
}
