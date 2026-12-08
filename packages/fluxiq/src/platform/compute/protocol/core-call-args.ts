import { computeFrameFields as f } from "./frame-fields.ts";
import type { ComputeCoreCallName, ComputeCoreCalls } from "./types.ts";

type ArgsOf = { [N in ComputeCoreCallName]: (value: unknown, where: string) => ComputeCoreCalls[N]["args"] };

const ARGS: ArgsOf = {
  "enrolment.ticket": (value, where) => {
    const bag = f.record(value, ["environmentId", "epoch"], where);
    return { environmentId: f.environmentId(bag, "environmentId", where), epoch: f.count(bag, "epoch", where) };
  },
  "credential.renew": (value, where) => {
    const bag = f.record(value, ["nonce", "counter", "signature"], where);
    return { nonce: f.token(bag, "nonce", where), counter: f.count(bag, "counter", where), signature: f.token(bag, "signature", where) };
  }
};

/** The two calls a host may make on Core, read strictly; every other name is refused. */
export const computeCoreCallArgs = Object.freeze({
  isName(name: string): name is ComputeCoreCallName {
    return Object.hasOwn(ARGS, name);
  },
  parse<N extends ComputeCoreCallName>(call: N, args: unknown): ComputeCoreCalls[N]["args"] {
    if (!Object.hasOwn(ARGS, call)) throw f.refuse("call", `"${String(call)}" is not a call Core accepts from a host`);
    return ARGS[call](args, call) as ComputeCoreCalls[N]["args"];
  }
});
