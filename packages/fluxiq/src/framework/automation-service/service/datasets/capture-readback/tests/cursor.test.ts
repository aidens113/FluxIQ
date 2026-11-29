import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { DatasetCaptureReadbackCursor } from "../cursor.ts";

it("separates authenticated byte pages, inventory pages, checkpoints and protocol versions", () => {
  const signer = new DatasetCaptureReadbackCursor();
  const fence = { position: 0, captureId: null, digest: createHash("sha256").digest("hex") };
  const binding = { projectId: "project.one", captureId: "capture.one" };
  const byte = signer.encode(binding, "a".repeat(64), { sequence: 0, byteOffset: 0 });
  const checkpoint = signer.checkpoint(binding.projectId, fence);
  const inventory = signer.inventory({ projectId: binding.projectId, after: fence, through: fence, position: 0 });
  expect(signer.decode(byte, binding).kind).toBe("capture_page");
  expect(signer.readCheckpoint(checkpoint, binding.projectId)).toEqual(fence);
  expect(signer.readInventory(inventory, binding.projectId)).toMatchObject({ position: 0 });
  for (const token of [checkpoint, inventory]) expect(() => signer.decode(token, binding)).toThrow(/^capture\.invalid_cursor$/u);
  for (const token of [byte, inventory]) expect(() => signer.readCheckpoint(token, binding.projectId)).toThrow(/^capture\.invalid_cursor$/u);
  for (const token of [byte, checkpoint]) expect(() => signer.readInventory(token, binding.projectId)).toThrow(/^capture\.invalid_cursor$/u);
  // An authenticated future-version envelope still refuses; MAC validity alone is insufficient.
  const seal: unknown = Reflect.get(signer, "seal");
  if (typeof seal !== "function") throw new Error("test.missing_signer");
  const future = seal.call(signer, { version: 2, kind: "inventory_checkpoint", projectId: binding.projectId, fence }) as string;
  expect(() => signer.readCheckpoint(future, binding.projectId)).toThrow(/^capture\.invalid_cursor$/u);
});
