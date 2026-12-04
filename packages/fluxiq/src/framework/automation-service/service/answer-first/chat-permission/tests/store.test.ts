import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { AutomationStudioAnswerFirstChatPermissionStore } from "../store.ts";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

it("keeps grants, declines and repair discoveries after the service restarts", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-chat-permission-"));
  roots.push(root);
  const open = () => new AutomationStudioAnswerFirstChatPermissionStore({ root }, { flowDirectory: () => root }, { ensureProjectStructure: async () => undefined });
  const store = open();
  await store.heard("project", "flow", { outcome: "granted", classes: ["delete"], requestId: "permission.granted" });
  await store.heard("project", "flow", { outcome: "declined", classes: ["move_money"], requestId: "permission.declined" });
  await store.unforeseen("project", "flow", ["send_or_publish"]);
  await store.needs("project", "flow", "sha256:task", ["delete"]);
  expect(await open().get("project", "flow")).toEqual({ granted: ["delete"], declined: ["move_money"], declinedRequestId: "permission.declined", unforeseen: ["send_or_publish"], needs: [{ instruction: "sha256:task", classes: ["delete"] }] });
});

it("t1131 finding 16: keeps what an instruction needs until the person has answered it, however many instructions came since", async () => {
  const store = new AutomationStudioAnswerFirstChatPermissionStore({ root: undefined }, { flowDirectory: () => "" }, { ensureProjectStructure: async () => undefined });
  await store.needs("project", "flow", "sha256:asked", ["delete"]);
  await store.heard("project", "flow", { outcome: "granted", classes: ["send_or_publish"], requestId: "permission.1" });
  for (let at = 0; at < 60; at += 1) await store.needs("project", "flow", `sha256:${at}`, ["send_or_publish"]);
  const instructions = async (): Promise<string[]> => (await store.get("project", "flow"))!.needs.map((entry) => entry.instruction);
  expect(await instructions()).toEqual(["sha256:asked", ...Array.from({ length: 20 }, (_, at) => `sha256:${at + 40}`)]);
  await store.heard("project", "flow", { outcome: "declined", classes: ["delete"], requestId: "permission.2" });
  await store.needs("project", "flow", "sha256:last", ["send_or_publish"]);
  expect(await instructions()).not.toContain("sha256:asked");
});
