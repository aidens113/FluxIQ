// The panel chat's FluxNode port: over a fake SDK client, connected on first use, and no request of the panel's own
// to the FluxNode API anywhere in this feature's source.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FluxNodeSdkClient } from "@fluxiq/ui-components";
import { createProgramChatTransport } from "../program-chat-transport";
import { createPanelFluxNodePort } from "../panel-fluxnode-port";
import { fakeProgramApi } from "../../tests/fake-program-api";

function fakeClient() {
  const calls: unknown[][] = [];
  const client: FluxNodeSdkClient = {
    startRun: async (request) => {
      calls.push(["startRun", request]);
      return { runId: "run-1", name: "chat.abc" };
    },
    follow: async function* (runId, after) {
      calls.push(["follow", runId, after]);
      yield { type: "ended" };
    },
    answer: async (runId, answer) => {
      calls.push(["answer", runId, answer]);
    },
    stop: async (runId) => {
      calls.push(["stop", runId]);
    },
    control: async (runId, action) => {
      calls.push(["control", runId, action]);
    },
    getRun: async (runId) => {
      calls.push(["getRun", runId]);
      return { runId };
    }
  };
  return { client, calls };
}

describe("the panel chat's FluxNode port", () => {
  it("connects once, on first use, and sends every call through the SDK client", async () => {
    const { client, calls } = fakeClient();
    let connects = 0;
    const port = createPanelFluxNodePort(async () => {
      connects += 1;
      return client;
    });
    expect(connects).toBe(0);
    expect(await port.start({ name: "chat.abc" })).toEqual({ ok: true, value: { runId: "run-1", name: "chat.abc" } });
    await port.answer("run-1", "ev-1", "done");
    await port.stop("run-1");
    await port.control("run-1", "take_over");
    await port.start({ resumeHandle: "h", addBudgetUsd: 1 });
    const seen: unknown[] = [];
    for await (const event of port.events("run-1", 3)) seen.push(event);
    expect(connects).toBe(1);
    expect(seen).toEqual([{ type: "ended" }]);
    expect(calls.map((call) => call[0])).toEqual(["startRun", "answer", "stop", "control", "startRun", "follow"]);
    expect(calls[4]).toEqual(["startRun", { resumeHandle: "h", addBudgetUsd: 1 }]);
    expect(calls[5]).toEqual(["follow", "run-1", 3]);
  });

  it("answers a plain failure when the connection cannot be made, and tries again next call", async () => {
    const { client } = fakeClient();
    let attempts = 0;
    const port = createPanelFluxNodePort(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("no");
      return client;
    });
    expect(await port.stop("run-1")).toMatchObject({ ok: false, sentence: "FluxIQ could not be reached from here. Try again." });
    expect(await port.stop("run-1")).toEqual({ ok: true, value: undefined });
    expect(attempts).toBe(2);
  });

  it("is the transport's fluxNodes and its runs go through it", async () => {
    const { client, calls } = fakeClient();
    const fluxNodes = createPanelFluxNodePort(async () => client);
    const transport = createProgramChatTransport(fakeProgramApi({}), { projectId: () => "p1", fluxNodes });
    expect(transport.fluxNodes).toBe(fluxNodes);
    await transport.runs.stop({ projectId: "p1", runId: "run-9" });
    expect(calls).toEqual([["stop", "run-9"]]);
  });
});

describe("the panel chat's source", () => {
  it("makes no request of its own to the FluxNode API and uses none of the removed run doors", () => {
    const root = join(__dirname, "..", "..");
    const files: string[] = [];
    const walk = (directory: string) => {
      for (const entry of readdirSync(directory)) {
        const path = join(directory, entry);
        if (statSync(path).isDirectory()) {
          if (entry !== "tests") walk(path);
        } else if (/\.tsx?$/u.test(entry)) {
          files.push(path);
        }
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const code = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("//") && !line.trimStart().startsWith("*"))
        .join("\n");
      expect(code, file).not.toMatch(/api\/fluxnode/u);
      expect(code, file).not.toMatch(/cancel-flow-bootstrap|cancel-runtime-session|pause-runtime-session|resume-runtime-session/u);
    }
  });
});
