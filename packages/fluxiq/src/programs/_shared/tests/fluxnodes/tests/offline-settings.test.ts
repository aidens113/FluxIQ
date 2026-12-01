// The panel's two offline settings on the runtime (t1114 I-7, B5): a person sets them for the workspace or one project
// (the panel route `/api/panel/offline-settings`), and every attempt in that project then resolves to them.

import { describe, expect, it } from "vitest";
import { createGlobalProgramRuntime } from "../../../runtime.ts";

describe("the runtime's offline settings", () => {
  it("keeps the panel's workspace and project offline settings, and an attempt in the project resolves to them", async () => {
    const runtime = createGlobalProgramRuntime();
    try {
      expect(await runtime.offlineSettings.resolvedFor("project-1")).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } });
      expect(await runtime.offlineSettings.setWorkspace({ offlineEngine: false })).toEqual({ offlineEngine: false });
      expect(await runtime.offlineSettings.setProject("project-1", { recordings: false })).toEqual({ recordings: false });
      expect(await runtime.offlineSettings.resolvedFor("project-1")).toEqual({ recordings: { value: false, setBy: "project" }, offlineEngine: { value: false, setBy: "workspace" } });
      expect(await runtime.offlineSettings.resolvedFor("project-2")).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: false, setBy: "workspace" } });
      expect(await runtime.offlineSettings.setProject("project-1", { recordings: null, offlineEngine: true })).toEqual({ offlineEngine: true });
      expect(await runtime.offlineSettings.resolvedFor("project-1")).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "project" } });
      expect(await runtime.offlineSettings.workspace()).toEqual({ offlineEngine: false });
      expect(await runtime.offlineSettings.project("project-1")).toEqual({ offlineEngine: true });
    } finally {
      runtime.detach();
      await runtime.settled();
    }
  });
});
