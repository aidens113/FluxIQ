// The port an attempt puts its questions through: no clock on the wait, and what the asker knows of the question passed on.
import { expect, it } from "vitest";
import type { AutomationStudioAsk, AutomationStudioParkingPort } from "../../../../../../runtime/automation-parking/index.ts";
import { automationStudioAnswerFirstUnboundedPort } from "../index.ts";

const ASK = { askId: "ask.1", kind: "choice", text: "Complete the check." } as unknown as AutomationStudioAsk;

it("t1131 H-5: passes on how many answers left the question standing, and no deadline", async () => {
  const told: Parameters<NonNullable<AutomationStudioParkingPort["awaitAnswer"]>>[1][] = [];
  const port = automationStudioAnswerFirstUnboundedPort({ open: () => undefined, awaitAnswer: async (_ask, wait) => {
    told.push(wait);
    return undefined;
  } }, () => undefined);
  const { signal } = new AbortController();
  await port.awaitAnswer!(ASK, { expiresAtMs: 5, signal, standing: 2 });
  await port.awaitAnswer!(ASK, { expiresAtMs: 5 });
  expect(told).toEqual([{ signal, standing: 2 }, {}]);
});
