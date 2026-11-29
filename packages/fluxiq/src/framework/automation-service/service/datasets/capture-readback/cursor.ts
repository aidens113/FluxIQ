import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { DatasetCaptureInventoryFence } from "../../../../persistence/automation/project/dataset-captures/index.ts";
import type { DatasetCaptureInventoryBinding } from "./inventory-binding.ts";

type Position = { sequence: number; byteOffset: number };
type Binding = { projectId: string; captureId: string };
type Cursor = Binding & Position & { version: 1; kind: "capture_page"; fingerprint: string };

/** One instance per service collaborator. Restart deliberately expires outstanding cursors. */
export class DatasetCaptureReadbackCursor {
  private readonly key = randomBytes(32);
  private readonly generation = randomBytes(16).toString("hex");

  encode(binding: Binding, fingerprint: string, position: Position): string {
    const value: Cursor = { version: 1, kind: "capture_page", projectId: binding.projectId, captureId: binding.captureId, fingerprint, sequence: position.sequence, byteOffset: position.byteOffset };
    return this.seal(value);
  }

  decode(token: string, binding: Binding): Cursor {
    const value = this.open(token);
    if (Object.keys(value).sort().join(",") !== "byteOffset,captureId,fingerprint,kind,projectId,sequence,version" || value.kind !== "capture_page" || value.projectId !== binding.projectId || value.captureId !== binding.captureId || typeof value.fingerprint !== "string" || !/^[a-f0-9]{64}$/u.test(value.fingerprint) || !integer(value.sequence) || !integer(value.byteOffset) || value.byteOffset % 3 !== 0) throw new Error("capture.invalid_cursor");
    return value as Cursor;
  }

  checkpoint(projectId: string, fence: DatasetCaptureInventoryFence): string {
    return this.seal({ version: 1, kind: "inventory_checkpoint", projectId, fence });
  }

  readCheckpoint(token: string, projectId: string): DatasetCaptureInventoryFence {
    const value = this.open(token);
    if (Object.keys(value).sort().join(",") !== "fence,kind,projectId,version" || value.kind !== "inventory_checkpoint" || value.projectId !== projectId || !fenceValue(value.fence)) throw new Error("capture.invalid_cursor");
    return value.fence;
  }

  inventory(binding: DatasetCaptureInventoryBinding): string {
    const value: Record<string, unknown> = { version: 1, kind: "inventory_page", projectId: binding.projectId, after: binding.after, through: binding.through, position: binding.position };
    if (Object.hasOwn(binding, "runId")) value.runId = binding.runId;
    return this.seal(value);
  }

  readInventory(token: string, projectId: string): DatasetCaptureInventoryBinding {
    const value = this.open(token);
    const filtered = Object.hasOwn(value, "runId");
    if (Object.keys(value).sort().join(",") !== (filtered ? "after,kind,position,projectId,runId,through,version" : "after,kind,position,projectId,through,version") || value.kind !== "inventory_page" || value.projectId !== projectId || !fenceValue(value.after) || !fenceValue(value.through) || !integer(value.position) || value.position < value.after.position || value.position > value.through.position || filtered && value.runId !== null && !identifier(value.runId)) throw new Error("capture.invalid_cursor");
    const result: DatasetCaptureInventoryBinding = { projectId, after: value.after, through: value.through, position: value.position };
    if (filtered) result.runId = value.runId as string | null;
    return result;
  }

  private seal(value: object): string {
    const body = Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
    const signed = `${this.generation}.${body}`;
    return `${signed}.${createHmac("sha256", this.key).update(signed).digest("base64url")}`;
  }

  private open(token: string): Record<string, unknown> {
    if (token.length > 4096) throw new Error("capture.invalid_cursor");
    const parts = token.split(".");
    if (parts.length !== 3 || !/^[a-f0-9]{32}$/u.test(parts[0]!) || !/^[A-Za-z0-9_-]+$/u.test(parts[1]!) || !/^[A-Za-z0-9_-]{43}$/u.test(parts[2]!)) throw new Error("capture.invalid_cursor");
    if (parts[0] !== this.generation) throw new Error("capture.cursor_expired");
    const actual = Buffer.from(parts[2]!, "base64url");
    const expected = createHmac("sha256", this.key).update(`${parts[0]}.${parts[1]}`).digest();
    if (actual.toString("base64url") !== parts[2] || actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error("capture.invalid_cursor");
    let decoded: unknown;
    try {
      const bytes = Buffer.from(parts[1]!, "base64url");
      if (bytes.toString("base64url") !== parts[1]) throw new Error();
      decoded = JSON.parse(bytes.toString("utf8"));
    } catch { throw new Error("capture.invalid_cursor"); }
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new Error("capture.invalid_cursor");
    const value = decoded as Record<string, unknown>;
    if (value.version !== 1) throw new Error("capture.invalid_cursor");
    return value;
  }
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(value) && value !== "." && value !== "..";
}

function fenceValue(value: unknown): value is DatasetCaptureInventoryFence {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fence = value as Record<string, unknown>;
  return Object.keys(fence).sort().join(",") === "captureId,digest,position" && integer(fence.position) && (fence.position === 0 ? fence.captureId === null : identifier(fence.captureId)) && typeof fence.digest === "string" && /^[a-f0-9]{64}$/u.test(fence.digest);
}
