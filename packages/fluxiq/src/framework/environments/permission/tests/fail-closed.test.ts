// An act class that is not one Core knows is never read as "nothing lasting":
// the call's consequences cannot be worked out, so they throw and the call is refused.

import { describe, expect, it } from "vitest";
import type { Environment, EnvironmentActionCall } from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeActClass } from "@fluxiq/contracts/fluxnode";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { environmentCallConsequences, environmentLastingActs } from "../index.ts";

const call: EnvironmentActionCall = { action: "tap", params: {}, nodes: { target: { text: "Send" } } };
/** A hand-built environment, as a host module could default-export without defining it: the unknown class is the point. */
const unknownClass = (act: string): FluxNodeActClass => act as unknown as FluxNodeActClass;
const withLastingAct = (lastingAct: (call: EnvironmentActionCall) => FluxNodeActClass | undefined): Environment => ({ ...kioskEnvironment, lastingAct });
const withActionLasting = (lasting: string): Environment => ({ ...kioskEnvironment, actions: { ...kioskEnvironment.actions, tap: { ...kioskEnvironment.actions.tap!, lasting: unknownClass(lasting) } } });

describe("a lasting act class Core does not know", () => {
  it("is refused when lastingAct returns it", () => {
    expect(() => environmentCallConsequences(withLastingAct(() => unknownClass("payment")), call, [])).toThrow("environment.invalid_lasting");
    expect(() => environmentLastingActs(withLastingAct(() => unknownClass("payment")), call)).toThrow("environment.invalid_lasting");
  });

  it("is refused when an action declares it", () => {
    expect(() => environmentCallConsequences(withActionLasting("Money"), call, [])).toThrow("environment.invalid_lasting");
  });

  it("is refused when lastingAct throws, since what the call does is then unknown", () => {
    expect(() => environmentCallConsequences(withLastingAct(() => { throw new Error("boom"); }), call, [])).toThrow("environment.invalid_lasting");
  });

  it("still reads the known classes and an answer of nothing", () => {
    expect(environmentCallConsequences(kioskEnvironment, call, [])).toEqual(["send_or_publish"]);
    expect(environmentCallConsequences(withLastingAct(() => undefined), call, [])).toEqual([]);
  });

  it("reads null from lastingAct as nothing lasting, as a host bridge may answer it", () => {
    const answersNull = withLastingAct(() => null as unknown as undefined);
    expect(environmentLastingActs(answersNull, call)).toEqual([]);
    expect(environmentCallConsequences(answersNull, call, [])).toEqual([]);
    expect(() => environmentCallConsequences(withLastingAct(() => unknownClass("")), call, [])).toThrow("environment.invalid_lasting");
  });
});
