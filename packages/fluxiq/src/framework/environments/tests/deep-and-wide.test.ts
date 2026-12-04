// What a view or an answer passes through on its way is read whole however deep it nests, and takes time in step with
// its size: each piece of it on its own, at a thousand and at ten thousand levels, with the innermost node's words the
// ones looked for.
import { describe, expect, it } from "vitest";
import { jsonText, type JsonObject, type JsonValue } from "@fluxiq/contracts/core";
import { environmentHeldValues, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeRules, environmentViewNodes } from "../../../runtime/environment-nodes/index.ts";
import { deepEnvironmentView } from "../../../runtime/environment-nodes/tests/deep-view.ts";
import { environmentWorkGrowth } from "../../../runtime/environment-nodes/tests/growth.ts";
import { screenEnvironmentClientAnswer } from "../client-text/index.ts";
import { environmentCellForModel, environmentLeftOutRows } from "../data/model/index.ts";
import { environmentCoreCell, environmentOtherData, environmentPlainRows, environmentSecretAttributeValues, readEnvironmentData } from "../data/read/index.ts";
import { environmentActTargets } from "../evidence/act-targets/index.ts";
import { environmentModelLens, environmentProjectedValue } from "../evidence/model-text/index.ts";
import { environmentActedOnItem, environmentShownNodes } from "../evidence/run-node/draft-facts/index.ts";
import { ENVIRONMENT_NO_SELF_CHANGES, environmentMaskBesides, environmentViewsEffect, environmentViewsUnchanged, environmentViewWithoutSelfChanges } from "../evidence/run-node/effect/index.ts";
import { environmentQuestionValues } from "../permission/question/index.ts";
import { environmentRecordedAct } from "../recording/index.ts";
import { environmentOffered, environmentRowNode } from "../targets/index.ts";
import { environmentPassiveViewText, environmentViewDigest } from "../views/index.ts";
import { kioskContext } from "./kiosk-context.ts";
import { kioskEnvironment as kiosk } from "./made-up-environment.ts";

const SLOW = 60_000;
const INNERMOST = "Innermost words";
const rules = environmentNodeRules(kiosk);
const held = environmentHeldValues(["harbour-4417"]);
/** What changes by itself: the outermost row's words. */
const TOP_CHANGES = { attributes: new Map([["r-0", new Set(["text"])]]), children: new Set<string>(), context: new Set<string>() };

/** A chain of rows, the innermost a button that says `words` and can be tapped. */
function chain(levels: number, words = INNERMOST): EnvironmentView {
  return deepEnvironmentView(levels, (level) => level === levels - 1
    ? { ref: "r-inner", attributes: { role: "button", text: words, pin: "harbour-4417" }, secret: ["pin"], actions: ["tap"] }
    : { ref: `r-${level}`, attributes: { role: "row", text: `Row ${level}` } });
}

function inner(view: EnvironmentView): EnvironmentNode {
  return environmentViewNodes(view).at(-1)!;
}

const asJson = (view: EnvironmentView): JsonObject => view as unknown as JsonObject;

describe.each([1_000, 10_000])("a view %i levels deep", (levels) => {
  const view = chain(levels);
  const same = chain(levels);
  const other = chain(levels, "Other words");
  const top = view.nodes[0] as unknown as JsonValue;
  const acted = new Set(["r-inner"]);

  it.each<[string, () => void]>([
    ["is told from another by what its innermost node says", () => {
      expect(environmentViewDigest(view)).toBe(environmentViewDigest(same));
      expect(environmentViewDigest(view)).not.toBe(environmentViewDigest(other));
    }],
    ["is read as passive text down to its innermost node, without its secret", () => {
      const text = environmentPassiveViewText(view, kiosk.attributes);
      expect(text).toContain(INNERMOST);
      expect(text).not.toContain("harbour-4417");
    }],
    ["is masked down to its innermost node", () => {
      const masked = environmentViewWithoutSelfChanges(view, { ...TOP_CHANGES, attributes: new Map([["r-inner", new Set(["text"])]]) });
      expect(inner(masked).attributes).toEqual({ role: "button", pin: "harbour-4417" });
      expect(environmentViewNodes(masked)).toHaveLength(levels);
    }],
    ["keeps a mask off the node acted on and what is around it", () => {
      const mask = { attributes: new Map([["r-inner", new Set(["text"])]]), children: new Set(["r-0"]), context: new Set<string>() };
      expect(environmentMaskBesides(mask, view, acted)).toEqual({ attributes: new Map(), children: new Set(), context: new Set() });
      expect(environmentMaskBesides(mask, view, new Set(["r-0"])).attributes.size).toBe(0);
    }],
    ["reads the same as itself and not as one whose innermost node differs", () => {
      expect(environmentViewsUnchanged(rules, TOP_CHANGES, view, same, acted)).toBe(true);
      expect(environmentViewsUnchanged(rules, TOP_CHANGES, view, other, acted)).toBe(false);
    }],
    ["shows what an act on its innermost node did", () => {
      expect(environmentViewsEffect(rules, ENVIRONMENT_NO_SELF_CHANGES, view, same, acted)).toBe("nothing");
      expect(environmentViewsEffect(rules, TOP_CHANGES, view, same, acted)).toBe("unknown");
      expect(environmentViewsEffect(rules, TOP_CHANGES, view, other, acted)).toBe("changed");
    }],
    ["shows every node", () => expect(environmentShownNodes(view)).toHaveLength(levels)],
    ["names the item its innermost node is in", () => {
      const listed: EnvironmentView = { settled: true, nodes: [...view.nodes, { ref: "r-beside", attributes: { role: "row" }, children: [{ ref: "r-tap", attributes: { role: "button" }, actions: ["tap"] }] }] };
      expect(environmentActedOnItem(kiosk, listed, inner(listed.nodes[0] === view.nodes[0] ? view : listed), "tap")).toMatch(/^item 1\/2 \(Row 0, /u);
    }],
    ["offers an action that only observes on its innermost node", () => {
      const action = { ...kiosk.actions.read!, offeredOn: "shown" as const };
      expect(environmentOffered.on("read", action, view, inner(view))).toBe(true);
      expect(environmentOffered.on("read", action, { ...view, nodes: [{ ...view.nodes[0]!, hidden: true }] }, inner(view))).toBe(false);
    }],
    ["is one cell of a table as the model reads it, its secret left out", () => {
      const cell = String(environmentCellForModel(kiosk, { at: top }, held));
      expect(cell).not.toContain("harbour-4417");
      expect(cell.length).toBeGreaterThan(0);
    }],
    ["is kept as a cell whole, its words screened down to the innermost", () => {
      expect(jsonText(environmentCoreCell(rules, { at: top }, (text) => text))).toContain(INNERMOST);
      let nested: JsonValue = INNERMOST;
      for (let level = 0; level < levels; level += 1) nested = level % 2 === 0 ? [nested] : { at: nested };
      expect(jsonText(environmentCoreCell(rules, nested, (text) => (text === INNERMOST ? "[gone]" : text)))).not.toContain(INNERMOST);
    }],
    ["gives up its innermost node's secret value to be held", () => expect(environmentSecretAttributeValues(asJson(view))).toEqual(["harbour-4417"])],
    ["is read as an answer's data", () => {
      expect(readEnvironmentData(kiosk, rules, view.nodes as unknown as JsonValue).status).not.toBe("malformed");
      const said = jsonText(environmentOtherData(rules, { at: top }, held, "kiosk.read"));
      expect(said).toContain(INNERMOST);
      expect(said).not.toContain("harbour-4417");
    }],
    ["is screened in a client's answer down to its innermost text", () => {
      const answer = screenEnvironmentClientAnswer({ data: { at: asJson(chain(levels, "It is harbour-4417")) } }, held, "kiosk.read");
      const text = jsonText(answer);
      expect(text).toContain(`Row ${levels - 2}`);
      expect(text).not.toContain("harbour-4417");
    }],
    ["is projected for the model down to its innermost node", () => {
      expect(jsonText(environmentProjectedValue(environmentModelLens(kiosk), { at: top }))).toContain(INNERMOST);
    }],
    ["is said whole in a question to a person", () => {
      const values = environmentQuestionValues(kiosk, { action: "type", params: { text: top }, nodes: {} }, { private: false, held });
      expect(values.some((value) => "value" in value && value.value === INNERMOST)).toBe(true);
      expect(values.some((value) => "value" in value && value.value === "harbour-4417")).toBe(false);
    }],
    ["is kept in a recorded act's parameter", () => {
      const mapped = { ...kiosk, recording: { pressed: () => ({ action: "type", params: { target: { ref: "r-code", attributes: { role: "field", text: "Code" }, secret: ["value"] }, text: top } }) } } as unknown as typeof kiosk;
      const act = environmentRecordedAct(mapped, rules, { eventType: "pressed", payload: {} } as Parameters<typeof environmentRecordedAct>[2]);
      expect(act!.parameters.text).not.toEqual(top);
      expect(jsonText(act!.parameters)).not.toContain(INNERMOST);
    }],
    ["is read for the nodes a row of it holds", () => {
      const targets = environmentActTargets(kioskContext(), (ask) => ask(), { projectId: "p", flowId: "f" });
      let held = environmentRowNode(rules, inner(view)) as unknown as JsonValue;
      for (let level = 1; level < levels; level += 1) held = level % 2 === 0 ? { at: held } : [held];
      expect(targets.rowNodes({ held })).toHaveLength(1);
      expect(jsonText(targets.row({ held }))).toContain("rowNode");
    }]
  ])("%s", (_name, check) => check(), SLOW);
});

/** The same amount of work in one piece and in as many pieces as it divides into. */
const keyed = (size: number): JsonObject[] => Array.from({ length: size }, (_, at) => ({ [`key${at}`]: `Value ${at}` }));
const listed = (size: number): EnvironmentView => ({ settled: true, nodes: [{ ref: "r-list", attributes: { role: "list" }, children: Array.from({ length: size }, (_, at) => ({ ref: `r-${at}`, attributes: { role: "row", text: `Row ${at}` }, children: [{ ref: `t-${at}`, attributes: { role: "button", text: "Take" }, actions: ["tap"] }] })) }] });

it.each<[string, (size: number) => () => unknown]>([
  ["a deep view's digest", (size) => {
    const view = chain(size);
    return () => environmentViewDigest(view);
  }],
  ["a deep view's mask", (size) => {
    const view = chain(size);
    return () => environmentMaskBesides({ ...TOP_CHANGES, children: new Set(["r-0"]) }, view, new Set(["r-inner"]));
  }],
  ["a deep view's effect", (size) => {
    const view = chain(size);
    return () => environmentViewsEffect(rules, TOP_CHANGES, view, view, new Set(["r-inner"]));
  }],
  ["a wide view's effect", (size) => {
    const view = listed(size);
    return () => environmentViewsEffect(rules, TOP_CHANGES, view, view, new Set(["t-1"]));
  }],
  ["a wide view's item", (size) => {
    const view = listed(size);
    return () => environmentActedOnItem(kiosk, view, inner(view), "tap");
  }],
  ["a deep cell", (size) => {
    const view = chain(size);
    return () => environmentCellForModel(kiosk, { at: view.nodes[0] as unknown as JsonValue }, held);
  }],
  ["rows with a key each", (size) => {
    const rows = keyed(size);
    return () => environmentPlainRows(kiosk, rows);
  }],
  ["rows with a secret column each", (size) => {
    const data = { coverage: { complete: true }, columns: Array.from({ length: size }, (_, at) => ({ key: `key${at}`, secret: true })), rows: keyed(size) };
    return () => readEnvironmentData(kiosk, rules, data);
  }],
  ["a cell whose every key is withheld", (size) => {
    const cell = Object.fromEntries(Array.from({ length: size }, (_, at) => [`key${at}`, 1]));
    return () => environmentCoreCell(rules, { cell }, () => "[withheld]");
  }],
  ["left-out rows with a key each", (size) => {
    const data = { coverage: { complete: true }, columns: Array.from({ length: size }, (_, at) => ({ key: `key${at}` })), rows: [], conditions: { tested: [{ column: "key1" }], leftOut: keyed(size).map((row) => ({ row, failed: [0] })) } };
    const read = readEnvironmentData(kiosk, rules, data as unknown as JsonValue);
    if (read.status !== "rows") throw new Error(read.status);
    return () => environmentLeftOutRows(kiosk, read.data, held, 3_000);
  }]
])("%s takes time in step with the size", (_name, prepare) => {
  expect(environmentWorkGrowth(prepare, 400, 4_000)).toBeLessThan(4);
}, SLOW);
