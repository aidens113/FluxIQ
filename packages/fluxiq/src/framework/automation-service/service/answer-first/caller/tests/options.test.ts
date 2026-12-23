// A caller's options, read: what is kept, and what is refused before anything runs.
import { describe, expect, it } from "vitest";
import { parseAutomationStudioPermittedConsequences } from "../../../../../../runtime/action-permission-requests/index.ts";
import { automationStudioAnswerFirstCallerOptionsRead as read, automationStudioAnswerFirstKeptCallerOptions } from "../index.ts";

describe("a caller's options", () => {
  it("reads nothing as nothing, and keeps each field it is given", () => {
    expect(read({})).toEqual({});
    const check = () => true;
    const sink = { raised: () => undefined };
    expect(read({ taskKey: "market.cheapest-listings:3f2a", fluxNodeRunId: "fnr-1", model: "claude-haiku-5-5", budgetUsd: 12, judge: "off", check, personAsk: sink })).toEqual({ taskKey: "market.cheapest-listings:3f2a", fluxNodeRunId: "fnr-1", model: "claude-haiku-5-5", budgetUsd: 12, judge: "off", check, personAsk: sink });
    expect(read(JSON.parse(JSON.stringify(automationStudioAnswerFirstKeptCallerOptions({ fluxNodeRunId: "fnr-1", taskKey: "t" })))).fluxNodeRunId).toBe("fnr-1");
    expect(read({ budgetUsd: 0 }).budgetUsd).toBe(0);
  });

  it("keeps an act scope of 1 to 512 characters, which a press's kept options read again, and refuses anything else", () => {
    expect(read({ actScope: "fluxnode.run.fnr-1" }).actScope).toBe("fluxnode.run.fnr-1");
    expect(read(JSON.parse(JSON.stringify(automationStudioAnswerFirstKeptCallerOptions({ taskKey: "t", actScope: "fluxnode.run.fnr-1" })))).actScope).toBe("fluxnode.run.fnr-1");
    for (const bad of ["", "  ", "x".repeat(513), 5, null]) expect(() => read({ actScope: bad }), JSON.stringify(bad)).toThrow(/actScope must be 1 to 512 characters/u);
  });

  it("keeps a humanness of 0 to 100 and refuses anything else", () => {
    for (const ok of [0, 40, 100]) expect(read({ humanness: ok }).humanness).toBe(ok);
    for (const bad of [-1, 101, 1.5, "5", Number.NaN]) expect(() => read({ humanness: bad }), String(bad)).toThrow(/humanness must be a whole number/u);
  });

  it("reads a scope into Core's consequences and lowercased sites without repeats", () => {
    expect(read({ scope: { permittedConsequences: ["create_new", "modify_existing", "create_new"], sites: ["Market.Example", "market.example", "localhost:3000"] } }).scope).toEqual({ permittedConsequences: parseAutomationStudioPermittedConsequences(["create_new", "modify_existing"]), sites: ["market.example", "localhost:3000"] });
    expect(read({ scope: { permittedConsequences: [] } }).scope).toEqual({ permittedConsequences: [] });
  });

  it("keeps a copy of the inputs, and refuses inputs that are not an object of JSON values", () => {
    const inputs = { title: "Atlas", count: 3 };
    const read_ = read({ inputs });
    expect(read_.inputs).toEqual(inputs);
    expect(read_.inputs).not.toBe(inputs);
    for (const bad of [null, ["Atlas"], "Atlas", { when: new Date(0) }]) expect(() => read({ inputs: bad }), JSON.stringify(bad)).toThrow(/inputs/u);
  });

  it("keeps prediction mode and predictionPolicy overrides and round-trips through kept options", () => {
    expect(read({ prediction: "shadow" }).prediction).toBe("shadow");
    const policy = { minConfidence: 0.9, minObservations: 3, ewmaAlpha: 0.4, decayOnMiss: 0.6, prepMinConfidence: 0.5, maxEntries: 200, ttlMs: 120_000, allowInExplore: true };
    const parsed = read({ prediction: "speculate_exec", predictionPolicy: policy });
    expect(parsed.prediction).toBe("speculate_exec");
    expect(parsed.predictionPolicy).toEqual(policy);
    expect(parsed.predictionPolicy).not.toBe(policy);
    const kept = JSON.parse(JSON.stringify(automationStudioAnswerFirstKeptCallerOptions({ taskKey: "t", prediction: "speculate_prep", predictionPolicy: { prepMinConfidence: 0.3 } })));
    expect(read(kept)).toEqual({ taskKey: "t", prediction: "speculate_prep", predictionPolicy: { prepMinConfidence: 0.3 } });
    expect(() => read({ prediction: "invalid" })).toThrow(/prediction must be/u);
    expect(() => read({ predictionPolicy: { unknownKey: 1 } })).toThrow(/"unknownKey"/u);
    expect(() => read({ predictionPolicy: { minConfidence: 0.1 } })).toThrow(/predictionPolicy\.minConfidence/u);
    expect(() => read({ predictionPolicy: { maxEntries: 2 } })).toThrow(/predictionPolicy\.maxEntries/u);
  });

  it("keeps repeatPolicy overrides and runOverrides.deadlines.actionTimeoutMs and round-trips through kept options", () => {
    const policy = {
      mode: "relaxed" as const,
      exactRepeatLimit: 4,
      nearRepeatAt: 7,
      sameSuccessAt: 9,
      sameActAt: 5,
      singleCycleAt: 0,
      noProgressWindow: 30,
      refusalsBeforeChange: 5,
      allowSameViewActionRepeat: true
    };
    const parsed = read({ repeatPolicy: policy, runOverrides: { deadlines: { actionTimeoutMs: 45_000 } } });
    expect(parsed.repeatPolicy).toEqual(policy);
    expect(parsed.repeatPolicy).not.toBe(policy);
    expect(parsed.runOverrides).toEqual({ deadlines: { actionTimeoutMs: 45_000 } });
    const kept = JSON.parse(JSON.stringify(automationStudioAnswerFirstKeptCallerOptions({
      taskKey: "t",
      repeatPolicy: { mode: "off", exactRepeatLimit: 0 },
      runOverrides: { deadlines: { actionTimeoutMs: 60_000 } }
    })));
    expect(read(kept)).toEqual({
      taskKey: "t",
      repeatPolicy: { mode: "off", exactRepeatLimit: 0 },
      runOverrides: { deadlines: { actionTimeoutMs: 60_000 } }
    });
    expect(() => read({ repeatPolicy: { unknownKey: 1 } })).toThrow(/"unknownKey"/u);
    expect(() => read({ repeatPolicy: { mode: "loose" } })).toThrow(/repeatPolicy\.mode/u);
    expect(() => read({ repeatPolicy: { exactRepeatLimit: -1 } })).toThrow(/repeatPolicy\.exactRepeatLimit/u);
    expect(() => read({ repeatPolicy: { noProgressWindow: 201 } })).toThrow(/repeatPolicy\.noProgressWindow/u);
    for (const bad of [null, [], "relaxed", 42]) {
      expect(() => read({ repeatPolicy: bad }), JSON.stringify(bad)).toThrow(/repeatPolicy must be an object/u);
    }
    for (const badNum of [Number.NaN, 1.5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => read({ repeatPolicy: { exactRepeatLimit: badNum } }), String(badNum)).toThrow(/repeatPolicy\.exactRepeatLimit/u);
    }
    expect(() => read({ repeatPolicy: JSON.parse("{\"__proto__\":{\"mode\":\"off\"}}") })).toThrow(/"__proto__"/u);
    expect(() => read({ repeatPolicy: { constructor: 1 } })).toThrow(/"constructor"/u);
    expect(() => read({ repeatPolicy: { toString: 1 } })).toThrow(/"toString"/u);
  });

  it("refuses what is wrong, naming it", () => {
    expect(() => read(null)).toThrow(/object/u);
    expect(() => read({ budget: 5 })).toThrow(/"budget"/u);
    expect(() => read({ fluxNodeRunId: "  " })).toThrow(/fluxNodeRunId/u);
    expect(() => read({ taskKey: "  " })).toThrow(/taskKey/u);
    expect(() => read({ taskKey: "k".repeat(513) })).toThrow(/taskKey/u);
    expect(() => read({ model: "has spaces" })).toThrow(/model/u);
    for (const budgetUsd of [-1, Number.NaN, Number.POSITIVE_INFINITY, "5", 100_001]) expect(() => read({ budgetUsd }), String(budgetUsd)).toThrow(/budgetUsd/u);
    expect(() => read({ judge: "never" })).toThrow(/judge/u);
    expect(() => read({ check: "x === 1" })).toThrow(/check/u);
    expect(() => read({ personAsk: {} })).toThrow(/raised/u);
    expect(() => read({ personAsk: { raised: () => undefined, answer: "yes" } })).toThrow(/answer/u);
    expect(() => read({ scope: { permittedConsequences: ["purchase"] } })).toThrow(/does not recognise/u);
    expect(() => read({ scope: { sites: ["market.example"] } })).toThrow(/list/u);
    expect(() => read({ scope: { permittedConsequences: [], sites: ["https://market.example/"] } })).toThrow(/sites/u);
    expect(() => read({ scope: { permittedConsequences: [], apps: ["notepad.exe"] } })).toThrow(/"apps"/u);
  });
});
