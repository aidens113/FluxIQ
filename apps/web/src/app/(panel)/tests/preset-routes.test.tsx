import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ notFound: vi.fn(() => { throw new Error("not-found"); }) }));
vi.mock("../../../features/data", () => ({ DataPage: () => null }));
vi.mock("../../../features/flows", () => ({ FlowsListPage: () => null }));
vi.mock("../../../features/runs", () => ({ RunsListPage: () => null }));
vi.mock("../../../features/chats", () => ({ ChatsPage: () => null, ChatThreadPage: () => null }));
vi.mock("../../../features/projects", () => ({ ProjectsPage: () => null }));
import { bindPanelSettings, unbindPanelSettings } from "../../product/tests/bind-panel-settings";
import ChatsRoute from "../chats/page";
import ProjectsRoute from "../projects/page";
import DataRoute from "../data/page";
import FlowsRoute from "../flows/page";
import RunsRoute from "../runs/page";

afterEach(unbindPanelSettings);

it("serves every list screen under the full preset", () => {
  expect(() => DataRoute()).not.toThrow();
  expect(() => FlowsRoute()).not.toThrow();
  expect(() => RunsRoute()).not.toThrow();
});
it("answers not found for Data when the preset hides it, so it is off and not only unlinked", () => {
  bindPanelSettings({ "panel.preset": "task-automation" });
  expect(() => DataRoute()).toThrow("not-found");
  expect(() => FlowsRoute()).not.toThrow();
});
it("serves Projects and Chats under every preset", () => {
  for (const preset of ["full", "data-collection", "task-automation"]) {
    bindPanelSettings({ "panel.preset": preset });
    expect(() => ProjectsRoute()).not.toThrow();
    expect(() => ChatsRoute()).not.toThrow();
  }
});
