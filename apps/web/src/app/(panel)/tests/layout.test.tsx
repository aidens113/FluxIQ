import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ authenticated: true }));
vi.mock("../../../lib/auth", () => ({ currentFluxIQUser: async () => state.authenticated ? { user: { id: "user.one" } } : null }));
vi.mock("../../AuthShell", () => ({ LoginPanel: () => <div>Login required</div> }));
// A request with no workspace session: the settings file and Core's defaults stand.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../../../lib/workspaces", () => ({ workspaceFluxIQ: async () => null }));
vi.mock("../../../features/panel-shell", () => ({ PanelShell: (props: { children: React.ReactNode }) => <div data-shell>{props.children}</div> }));
const hosted = vi.hoisted(() => ({ on: [] as string[] }));
vi.mock("../../product/hosted/hosted-pages-on", async (original) => ({ ...(await original<object>()), hostedPagesOn: () => hosted.on }));
import { bindPanelSettings, unbindPanelSettings } from "../../product/tests/bind-panel-settings";
import PanelLayout from "../layout";

beforeEach(() => {
  state.authenticated = true;
  hosted.on = [];
  unbindPanelSettings();
});
it("puts a signed-in person's page inside the shell", async () => {
  const html = renderToStaticMarkup(await PanelLayout({ children: <p>The page</p> }));
  expect(html).toContain("data-shell");
  expect(html).toContain("The page");
});
it("keeps the sign-in surface for a signed-out person, without the shell or the page", async () => {
  state.authenticated = false;
  const html = renderToStaticMarkup(await PanelLayout({ children: <p>The page</p> }));
  expect(html).toContain("Login required");
  expect(html).not.toContain("data-shell");
  expect(html).not.toContain("The page");
});

it("hands the shell the screens the deployment's preset shows", async () => {
  bindPanelSettings({ "panel.preset": "task-automation" });
  const element = await PanelLayout({ children: <p>The page</p> });
  expect(element.props.pages).toEqual(["home", "projects", "flows", "runs", "chats", "security", "settings"]);
});
it("lists the hosted screens only when their features are on", async () => {
  const pages = async () => (await PanelLayout({ children: <p>The page</p> })).props.pages as string[];
  expect(await pages()).not.toContain("cloud");
  expect(await pages()).not.toContain("billing");
  hosted.on = ["cloud", "billing"];
  const shown = await pages();
  expect(shown).toEqual(["home", "projects", "flows", "runs", "cloud", "data", "chats", "security", "billing", "settings"]);
});
it("fails plainly on an unknown preset", async () => {
  bindPanelSettings({ "panel.preset": "nope" });
  await expect(PanelLayout({ children: <p>The page</p> })).rejects.toThrow("is not a panel preset");
});
