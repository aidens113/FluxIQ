import { afterEach, describe, expect, it } from "vitest";
import { AutomationStudioHandOffs } from "../../hand-offs/index.ts";
import { handOffSignatureHeader } from "../../signature/index.ts";
import { settleAutomationStudioHandOff } from "../index.ts";

const SECRET = "test-only-signing-secret";
const held: AutomationStudioHandOffs[] = [];

function store(): AutomationStudioHandOffs {
  const handOffs = new AutomationStudioHandOffs();
  held.push(handOffs);
  return handOffs;
}

afterEach(() => {
  for (const handOffs of held.splice(0)) {
    // End every hand-off so no timer is left behind.
    for (const id of ["need-1", "need-2"]) handOffs.endNeed("hooks", id, { outcome: "declined", reason: "cancelled" });
  }
});

function callback(handOffId: string, token: string, outcome: object, options: { secret?: string; atMs?: number; bearer?: string } = {}) {
  const rawBody = JSON.stringify(outcome);
  const seconds = Math.floor((options.atMs ?? Date.now()) / 1000);
  return { handOffId, authorization: options.bearer ?? `Bearer ${token}`, signature: handOffSignatureHeader(options.secret ?? SECRET, seconds, rawBody), rawBody };
}

function open(handOffs: AutomationStudioHandOffs, permission = false, untilMs = Date.now() + 60_000) {
  return handOffs.open({ handlerId: "hooks", needId: permission ? "need-2" : "need-1", permission, secret: SECRET, untilMs });
}

describe("settleAutomationStudioHandOff", () => {
  it("settles once, repeats the same outcome as already settled, and refuses a different one", async () => {
    const handOffs = store();
    const opened = open(handOffs);
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, opened.token, { outcome: "resolved", note: "Done by the on-call person." }))).toEqual({ status: 200, body: { status: "settled" } });
    await expect(opened.final).resolves.toEqual({ outcome: "resolved", note: "Done by the on-call person." });
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, opened.token, { outcome: "resolved" }))).toEqual({ status: 200, body: { status: "already_settled" } });
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, opened.token, { outcome: "declined" })).status).toBe(409);
  });

  it("answers 401 for a missing or wrong token, a wrong secret, or a stale signature", () => {
    const handOffs = store();
    const opened = open(handOffs);
    const body = { outcome: "resolved" };
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, opened.token, body, { bearer: "" })).status).toBe(401);
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, "not-the-token", body)).status).toBe(401);
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, opened.token, body, { secret: "another-secret" })).status).toBe(401);
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, opened.token, body, { atMs: Date.now() - 6 * 60_000 })).status).toBe(401);
    expect(settleAutomationStudioHandOff(handOffs, { ...callback(opened.handOffId, opened.token, body), signature: null }).status).toBe(401);
    expect(handOffs.heldCount()).toBe(1);
  });

  it("answers 400 for a bad body, and for resolved on a permission question", () => {
    const handOffs = store();
    const opened = open(handOffs);
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, opened.token, { outcome: "maybe" })).status).toBe(400);
    expect(settleAutomationStudioHandOff(handOffs, callback(opened.handOffId, opened.token, { outcome: "declined", reason: "lost_reply" })).status).toBe(400);
    expect(settleAutomationStudioHandOff(handOffs, { ...callback(opened.handOffId, opened.token, {}), rawBody: "not json" }).status).toBe(401);
    const permission = open(handOffs, true);
    expect(settleAutomationStudioHandOff(handOffs, callback(permission.handOffId, permission.token, { outcome: "resolved" })).status).toBe(400);
    expect(settleAutomationStudioHandOff(handOffs, callback(permission.handOffId, permission.token, { outcome: "declined", reason: "relayed" }))).toEqual({ status: 200, body: { status: "settled" } });
  });

  it("answers 400 for an unreadable body that is correctly signed", () => {
    const handOffs = store();
    const opened = open(handOffs);
    const rawBody = "not json";
    const signature = handOffSignatureHeader(SECRET, Math.floor(Date.now() / 1000), rawBody);
    expect(settleAutomationStudioHandOff(handOffs, { handOffId: opened.handOffId, authorization: `Bearer ${opened.token}`, signature, rawBody }).status).toBe(400);
  });

  it("answers 410 once the hand-off ended, its time ran out, or it never existed", async () => {
    const handOffs = store();
    const ended = open(handOffs);
    handOffs.end(ended.handOffId, { outcome: "declined", reason: "answered_elsewhere" });
    await expect(ended.final).resolves.toMatchObject({ reason: "answered_elsewhere" });
    expect(settleAutomationStudioHandOff(handOffs, callback(ended.handOffId, ended.token, { outcome: "resolved" })).status).toBe(410);

    const expired = open(handOffs, false, Date.now() + 30);
    await expect(expired.final).resolves.toMatchObject({ outcome: "declined", reason: "deadline" });
    expect(settleAutomationStudioHandOff(handOffs, callback(expired.handOffId, expired.token, { outcome: "resolved" })).status).toBe(410);

    expect(settleAutomationStudioHandOff(handOffs, callback("ho_unknown", "token", { outcome: "resolved" })).status).toBe(410);
    expect(handOffs.heldCount()).toBe(0);
  });
});
