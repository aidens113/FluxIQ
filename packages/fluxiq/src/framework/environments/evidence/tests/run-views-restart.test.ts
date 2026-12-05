// G18 (t1134): a host restarted mid-run goes on with the ids its model was
// shown. A second `EnvironmentRunViews` over the same Core build state is that
// host restarted: it reads the run's copy back (`restore`) and keeps every id,
// never hands a retired or taken id to another node, and lets the copy go when
// the run ends.

import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { AutomationStudioProjectPaths } from "../../../automation-service/service/paths/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { automationStudioDomainBuildState, AutomationStudioDomainBuildStateStore, type AutomationStudioDomainBuildState } from "../../../../runtime/flow-authoring/domain-build-state/index.ts";
import { runWithAutomationStudioEvidenceBuildScope } from "../../../../runtime/llm/index.ts";
import { EnvironmentRunViews } from "../index.ts";

const DOMAIN = "environment.shop";
const SCOPE = { projectId: "project.shop", flowId: "flow.shop" };
const BUILD = { ...SCOPE, buildId: "build.shop" };

/** A made-up shop: a control's id comes from its words; its place is weighted and exact, so a control whose words change is found again by its place. */
const SHOP: EnvironmentNodeRules = {
  environmentId: "shop",
  attributes: { text: { weight: 24, showToModel: true, modelFormat: "quoted" }, place: { weight: 40, compare: "exact", showToModel: false } },
  identity: { idFrom: ["text"] }
};
const control = (text: string, place: string, ref = `r-${place}`): EnvironmentNode => ({ ref, attributes: { text, place }, actions: ["press"] });
const view = (...nodes: EnvironmentNode[]): EnvironmentView => ({ nodes, settled: true });
const rows = (count: number): EnvironmentNode[] => Array.from({ length: count }, (_, index) => control(`Entry ${String(index)}`, `row-${String(index)}`));

/** One host's storage: Core's own build state store in memory, as a FluxIQ instance with the domain registered carries it. */
function hostStorage(): AutomationStudioDomainBuildState {
  const domainBuildState = new AutomationStudioDomainBuildStateStore(() => new AutomationStudioProjectPaths(undefined));
  return automationStudioDomainBuildState({ domains: { maybeGet: (id: string) => (id === DOMAIN ? {} : undefined) }, programs: { automationStudio: { domainBuildState } } }, DOMAIN);
}

/** A host over `storage`: its run views, with every call made inside the build. */
function host(storage: AutomationStudioDomainBuildState) {
  const views = new EnvironmentRunViews(SHOP, () => storage);
  const inBuild = <T>(fn: () => T): T => runWithAutomationStudioEvidenceBuildScope(BUILD, fn);
  return {
    views,
    present: (shown: EnvironmentView) => inBuild(() => views.present(SCOPE, shown)).text,
    resolve: (shown: EnvironmentView, id: string) => inBuild(() => views.resolve(SCOPE, shown, id, "press")),
    restore: () => inBuild(() => views.restore(SCOPE))
  };
}

function idOf(text: string, words: string): string {
  const id = /\[(n[a-z2-7]+)\]/u.exec(text.split("\n").find((line) => line.includes(`"${words}"`)) ?? "")?.[1];
  if (!id) throw new Error(`no id for ${words} in:\n${text}`);
  return id;
}

describe("a run's ids across a host restart", () => {
  it("resolves an id shown before the restart on the same node, with no new view shown", async () => {
    const storage = hostStorage();
    const before = host(storage);
    const first = before.present(view(control("Keep", "a"), control("Delete", "b")));
    const keep = idOf(first, "Keep");
    const second = before.present(view(control("Archive", "a2"), control("Delete", "b")));
    const archive = idOf(second, "Archive");
    const del = idOf(second, "Delete");
    expect(await before.views.settled()).toEqual([]);

    const after = host(storage);
    await after.restore();
    const now = view(control("Archive", "a2", "r-new-archive"), control("Delete", "b", "r-new-delete"));
    expect(after.resolve(now, archive)).toMatchObject({ ok: true, node: { ref: "r-new-archive" } });
    expect(after.resolve(now, del)).toMatchObject({ ok: true, node: { ref: "r-new-delete" } });
    // Keep's node went before the restart, so its id names nothing now, and never Archive, which took its place.
    expect(after.resolve(now, keep)).toMatchObject({ ok: false, code: "environment.node.gone" });
    expect(idOf(after.present(now), "Delete")).toBe(del);
  });

  it("refuses every id after a restart without its copy: a fresh host shows nothing as shown", async () => {
    const storage = hostStorage();
    const before = host(storage);
    const keep = idOf(before.present(view(control("Keep", "a"))), "Keep");
    await before.views.settled();
    const unrestored = host(hostStorage());
    await unrestored.restore();
    expect(unrestored.resolve(view(control("Keep", "a")), keep)).toMatchObject({ ok: false });
  });

  it("keeps an id its node took over from another view, and never gives that id to a new node whose words would mint it", async () => {
    const storage = hostStorage();
    const before = host(storage);
    const add = idOf(before.present(view(control("Add", "p1"))), "Add");
    // The words change, so the node's own key changes; its exact place finds it again, and it keeps its id.
    expect(idOf(before.present(view(control("Add item", "p1"))), "Add item")).toBe(add);
    await before.views.settled();

    const after = host(storage);
    await after.restore();
    // A new control with the words the first id was minted from: the engine alone would mint that id again.
    const now = view(control("Add item", "p1"), control("Add", "p9"));
    const shown = after.present(now);
    expect(idOf(shown, "Add item")).toBe(add);
    const fresh = idOf(shown, "Add");
    expect(fresh).not.toBe(add);
    expect(after.resolve(now, add)).toMatchObject({ ok: true, node: { attributes: { place: "p1" } } });
    expect(after.resolve(now, fresh)).toMatchObject({ ok: true, node: { attributes: { place: "p9" } } });
  });

  it("never gives an id retired before the restart to a node that comes after it", async () => {
    const storage = hostStorage();
    const before = host(storage);
    const pay = idOf(before.present(view(control("Pay", "x1"), control("Back", "x2"))), "Pay");
    before.present(view(control("Back", "x2")));
    await before.views.settled();

    const after = host(storage);
    await after.restore();
    // Same words, another place: an exact attribute tells it apart, so it is a new node.
    const now = view(control("Pay", "x9"), control("Back", "x2"));
    const again = idOf(after.present(now), "Pay");
    expect(again).not.toBe(pay);
    expect(after.resolve(now, pay)).toMatchObject({ ok: false, code: "environment.node.gone" });
  });

  it("still refuses an id whose node reads differently from what was shown before the restart", async () => {
    const storage = hostStorage();
    const before = host(storage);
    const id = idOf(before.present(view(control("Buy", "q1"))), "Buy");
    await before.views.settled();
    const unchanged = host(storage);
    await unchanged.restore();
    expect(unchanged.resolve(view(control("Buy", "q1")), id)).toMatchObject({ ok: true });
    await unchanged.views.settled();
    // Its words, which the model was shown, change; its exact place keeps its id, so the call is refused as changed.
    const changed = host(storage);
    await changed.restore();
    expect(changed.resolve(view(control("Buy now", "q1")), id)).toMatchObject({ ok: false, code: "environment.node.changed" });
  });

  it("keeps a range of a collapsed run asked for before the restart", async () => {
    const storage = hostStorage();
    const before = host(storage);
    const listing = view(...rows(5000));
    const shown = before.present(listing);
    expect(shown).toMatch(/similar entries shown/u);
    const run = /\[(run-n[a-z2-7]+)\]/u.exec(shown)?.[1];
    if (!run) throw new Error("no collapsed run");
    const more = runWithAutomationStudioEvidenceBuildScope(BUILD, () => before.views.showMore(SCOPE, { run, startIndex: 1500, endIndexExclusive: 1502 }));
    if (!more.ok) throw new Error(more.message);
    const late = idOf(more.text, "Entry 1501");
    await before.views.settled();

    const after = host(storage);
    await after.restore();
    expect(after.resolve(view(...rows(5000)), late)).toMatchObject({ ok: true, node: { attributes: { text: "Entry 1501" } } });
  });

  it("gives rows read after the restart an id no rows read before it had, and knows none of those", async () => {
    const storage = hostStorage();
    const table = { columns: [], total: 0, cells: () => [] };
    const held = { rows: table, leftOut: table };
    const before = host(storage);
    const first = before.views.rows.keep(SCOPE, held).rows;
    before.present(view(control("Keep", "a")));
    await before.views.settled();

    const after = host(storage);
    await after.restore();
    expect(after.views.rows.table(SCOPE, first)).toBeUndefined();
    expect(after.views.rows.keep(SCOPE, held).rows).not.toBe(first);
  });

  it("lets the copy go when the run ends, so a restart after it starts with nothing shown", async () => {
    const storage = hostStorage();
    const before = host(storage);
    const keep = idOf(before.present(view(control("Keep", "a"))), "Keep");
    await before.views.settled();
    before.views.release(SCOPE);
    await before.views.settled();
    expect(await storage.get(BUILD, "environment.run-views")).toBeUndefined();
    const after = host(storage);
    await after.restore();
    expect(after.resolve(view(control("Keep", "a")), keep)).toMatchObject({ ok: false, code: "environment.node.unknown" });
  });

  it("restores nothing from a copy that does not read whole", async () => {
    const storage = hostStorage();
    const before = host(storage);
    const keep = idOf(before.present(view(control("Keep", "a"))), "Keep");
    await before.views.settled();
    const copy = (await storage.get(BUILD, "environment.run-views")) as Record<string, unknown>;
    await storage.put(BUILD, "environment.run-views", { ...copy, key: "c2hvcnQ=" });
    const after = host(storage);
    await after.restore();
    expect(after.resolve(view(control("Keep", "a")), keep)).toMatchObject({ ok: false, code: "environment.node.unknown" });
  });

  it("removes the copy when a write of it fails, so a restart refuses ids rather than read a copy older than what the model saw", async () => {
    const storage = hostStorage();
    let failing = false;
    const flaky: AutomationStudioDomainBuildState = {
      domainId: storage.domainId,
      get: (scope, key) => storage.get(scope, key),
      put: (scope, key, value) => (failing ? Promise.reject(Object.assign(new Error("disk full"), { code: "storage.full" })) : storage.put(scope, key, value)),
      drop: (scope, key) => storage.drop(scope, key)
    };
    const before = host(flaky);
    before.present(view(control("Keep", "a")));
    await before.views.settled();
    expect(await storage.get(BUILD, "environment.run-views")).toBeDefined();
    failing = true;
    const archive = idOf(before.present(view(control("Archive", "b"))), "Archive");
    expect(await before.views.settled()).toEqual([{ build: BUILD, reason: "storage.full" }]);
    expect(await storage.get(BUILD, "environment.run-views")).toBeUndefined();
    const after = host(storage);
    await after.restore();
    expect(after.resolve(view(control("Archive", "b")), archive)).toMatchObject({ ok: false, code: "environment.node.unknown" });
  });

  it("keeps nothing for a call outside every build, and lets a run go when Core ends its build", async () => {
    const storage = hostStorage();
    const outside = new EnvironmentRunViews(SHOP, () => storage);
    outside.present(SCOPE, view(control("Keep", "a")));
    await outside.settled();
    expect(await storage.get(BUILD, "environment.run-views")).toBeUndefined();

    const inside = host(storage);
    const keep = idOf(inside.present(view(control("Keep", "a"))), "Keep");
    inside.views.buildEnded(BUILD);
    expect(inside.resolve(view(control("Keep", "a")), keep)).toMatchObject({ ok: false });
  });
});
