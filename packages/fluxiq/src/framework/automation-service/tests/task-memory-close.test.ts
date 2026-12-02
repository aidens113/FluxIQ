// @fluxiq-test-group real-sql
// A closing service waits for the task memory's writes (t1124, `../service.ts` `close()`, `../service/answer-first/task-memory/store.ts`
// `drained`). A write still on its way at close is kept, and the next Core that opens the same data reads it.
// The write is held where a loaded disk holds it: in making the project's folders, inside the task's own queue.

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioService } from "../service.ts";
import { AutomationStudioAnswerFirstTaskMemoryStore, automationStudioAnswerFirstTaskMemoryOf } from "../service/answer-first/task-memory/index.ts";

let tempRoot: string;
const open = new Set<AutomationStudioService>();

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-task-memory-close-"));
});

afterEach(async () => {
  await Promise.all([...open].map((service) => service.close()));
  open.clear();
  await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
});

async function turns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

describe("a closing service", () => {
  it("waits for a task memory write still on its way, which the next Core then reads", async () => {
    const service = new AutomationStudioService({ dataDir: tempRoot });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    // The service's task memory, made here first with a project port that holds the write until it is let go.
    const projects = {
      ensureProjectStructure: async (projectId: string) => {
        await held;
        await mkdir(path.dirname(service.projectPaths.projectFile(projectId, "task-memory", "task.json")), { recursive: true });
      }
    } as unknown as ConstructorParameters<typeof AutomationStudioAnswerFirstTaskMemoryStore>[1];
    const memory = automationStudioAnswerFirstTaskMemoryOf(service, { paths: service.projectPaths, projects });
    const drained = vi.spyOn(memory, "drained");
    const writing = memory.update("project.1", "task.a", (current) => ({ ...current, flowId: "flow.1", attempts: [...current.attempts, { attemptId: "attempt.1", flowId: "flow.1", ordinal: 1, route: "build", steps: [] }] }));

    let closed = false;
    const closing = service.close().then(() => { closed = true; });
    await Promise.race([closing, turns(50)]);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(closed).toBe(false);
    expect(drained).toHaveBeenCalledTimes(1);

    release();
    await closing;
    // The next Core over the same data, before anything of the first is awaited again.
    const next = new AutomationStudioService({ dataDir: tempRoot });
    open.add(next);
    const reopened = automationStudioAnswerFirstTaskMemoryOf(next, { paths: next.projectPaths, projects: next.projects });
    expect((await reopened.get("project.1", "task.a"))?.attempts.map((attempt) => attempt.attemptId)).toEqual(["attempt.1"]);
    expect(await reopened.attemptLocation("project.1", "attempt.1")).toEqual({ taskId: "task.a", flowId: "flow.1" });
    await writing;
  });
});
