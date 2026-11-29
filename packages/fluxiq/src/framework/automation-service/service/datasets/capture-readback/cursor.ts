import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

type Position = { sequence: number; byteOffset: number };
type Binding = { projectId: string; captureId: string };
type Cursor = Binding & Position & { version: 1; fingerprint: string };

/** One instance per service collaborator. Restart deliberately expires outstanding cursors. */
export class DatasetCaptureReadbackCursor {
  private readonly key = randomBytes(32);
  private readonly generation = randomBytes(16).toString("hex");

  encode(binding: Binding, fingerprint: string, position: Position): string {
    const value: Cursor = { version: 1, projectId: binding.projectId, captureId: binding.captureId, fingerprint, sequence: position.sequence, byteOffset: position.byteOffset };
    const body = Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
    const signed = `${this.generation}.${body}`;
    return `${signed}.${createHmac("sha256", this.key).update(signed).digest("base64url")}`;
  }

  decode(token: string, binding: Binding): Cursor {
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
    if (Object.keys(value).sort().join(",") !== "byteOffset,captureId,fingerprint,projectId,sequence,version" || value.version !== 1 || value.projectId !== binding.projectId || value.captureId !== binding.captureId || typeof value.fingerprint !== "string" || !/^[a-f0-9]{64}$/u.test(value.fingerprint) || !integer(value.sequence) || !integer(value.byteOffset) || value.byteOffset % 3 !== 0) throw new Error("capture.invalid_cursor");
    return value as Cursor;
  }
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
