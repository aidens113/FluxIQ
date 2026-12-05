// What an act its client answered as done did, as its views show it: a change
// counts on the acted-on node and inside it whatever of them also changes by
// itself, and a view that reads the same says nothing was done only where the act
// would have shown.

import { describe, expect, it } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { lockerScreen } from "../../tests/parcel-lockers.ts";
import { environmentActEffect } from "../index.ts";
import { bareScreen, tickingLockers, tickingScreen } from "./ticking-lockers.ts";

const NOW = { votes: 14, seconds: 58, inside: 6 };

/** The lockers after idle screens on which the votes, the clock and what is inside Queue each changed twice. */
function ticking() {
  const kiosk = tickingLockers();
  kiosk.idle(tickingScreen(), tickingScreen({ votes: 13, seconds: 59, inside: 5 }), tickingScreen(NOW));
  return kiosk;
}

describe("the effect of an act", () => {
  it("is a change of the node it was on, though that node also changes by itself", async () => {
    const kiosk = ticking();
    expect(await environmentActEffect(kiosk, kiosk.act(["r-vote"], tickingScreen({ ...NOW, votes: 15 })))).toBe("changed");
  });

  it("is a change inside the node it was on, though that also changes by itself", async () => {
    const kiosk = ticking();
    expect(await environmentActEffect(kiosk, kiosk.act(["r-queue"], tickingScreen({ ...NOW, inside: 7 })))).toBe("changed");
  });

  it.each([["on the node it was on", "r-vote"], ["inside the node it was on", "r-queue"]])("is unknown when nothing changed and what could have shown it changes by itself: %s", async (_name, ref) => {
    const kiosk = ticking();
    expect(await environmentActEffect(kiosk, kiosk.act([ref], tickingScreen(NOW)))).toBe("unknown");
  });

  it.each<[string, { votes?: number; seconds?: number; inside?: number }]>([
    ["the votes", { votes: 15 }],
    ["the clock", { seconds: 57 }],
    ["what is inside another", { inside: 7 }],
    ["all of them", { votes: 15, seconds: 57, inside: 7 }]
  ])("is unknown when what changes by itself elsewhere did, and nothing else: %s", async (_name, change) => {
    const kiosk = ticking();
    expect(await environmentActEffect(kiosk, kiosk.act(["r-release"], tickingScreen({ ...NOW, ...change })))).toBe("unknown");
  });

  it("is nothing when nothing changed, and only other places change by themselves", async () => {
    const kiosk = ticking();
    expect(await environmentActEffect(kiosk, kiosk.act(["r-release"], tickingScreen(NOW)))).toBe("nothing");
  });

  it("is unknown where all the rest of the view changes by itself, and nothing where none of it does", async () => {
    const kiosk = tickingLockers();
    kiosk.idle(bareScreen(60), bareScreen(59), bareScreen(58));
    expect(await environmentActEffect(kiosk, kiosk.act(["r-start"], bareScreen(58)))).toBe("unknown");
    const still = tickingLockers();
    still.idle(bareScreen(60));
    expect(await environmentActEffect(still, still.act(["r-start"], bareScreen(60)))).toBe("nothing");
  });

  it("is a change that comes after the answer", async () => {
    const kiosk = ticking();
    const act = kiosk.act(["r-release"], tickingScreen(NOW));
    setTimeout(() => kiosk.store.accept(kiosk.sessionId, tickingScreen({ ...NOW, held: 3 })), 30);
    expect(await environmentActEffect(kiosk, act)).toBe("changed");
  });

  it("is unknown with no settled view since, and on a node that is not in the view it was made in", async () => {
    const kiosk = ticking();
    expect(await environmentActEffect(kiosk, kiosk.act(["r-release"]))).toBe("unknown");
    expect(await environmentActEffect(kiosk, kiosk.act(["r-release"], tickingScreen({ ...NOW, settled: false })))).toBe("unknown");
    const other = ticking();
    expect(await environmentActEffect(other, other.act([], tickingScreen(NOW), { targets: { target: { kind: "lever", label: "Nowhere" } } }))).toBe("unknown");
  });
});

/** The lockers' main screen, its code field keeping the code typed into it secret (so no view holds the code); `status`, what the panel says. */
function codeKept(over: { status?: string; kept?: boolean } = {}): EnvironmentView {
  const screen = lockerScreen(over.status === undefined ? {} : { status: over.status });
  return { ...screen, nodes: screen.nodes.map((node) => (node.ref === "r-code" && over.kept !== false ? { ...node, secret: ["code"] } : node)) };
}

describe("the effect of an act on a node that keeps a secret", () => {
  it("is a change where the view says something else since, as for any node", async () => {
    const kiosk = tickingLockers();
    kiosk.idle(codeKept());
    expect(await environmentActEffect(kiosk, kiosk.act(["r-code"], codeKept({ status: "Code taken: 1 parcel" })))).toBe("changed");
  });

  it("is a change where the node's secret comes or goes", async () => {
    const empty = tickingLockers();
    empty.idle(codeKept({ kept: false }));
    expect(await environmentActEffect(empty, empty.act(["r-code"], codeKept()))).toBe("changed");
    const kept = tickingLockers();
    kept.idle(codeKept());
    expect(await environmentActEffect(kept, kept.act(["r-code"], codeKept({ kept: false })))).toBe("changed");
  });

  it("is unknown, never nothing, where the views read the same: the act may have changed only what the node keeps secret", async () => {
    const kept = tickingLockers();
    kept.idle(codeKept());
    expect(await environmentActEffect(kept, kept.act(["r-code"], codeKept()))).toBe("unknown");
    // The same screens, the field keeping nothing secret: an act there would have shown.
    const plain = tickingLockers();
    plain.idle(codeKept({ kept: false }));
    expect(await environmentActEffect(plain, plain.act(["r-code"], codeKept({ kept: false })))).toBe("nothing");
  });
});
