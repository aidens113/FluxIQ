import type { ResultDataGraphDataValue } from "../contracts/index.ts";
import { automationStudioDatasetCaptureData, freezeAutomationStudioDatasetCaptureData } from "../../records/source/index.ts";

const key = Symbol("result graph output");
const held = new WeakMap<object, ResultDataGraphDataValue>();
const tokenOf = (value: unknown): object | undefined => {
  const token: unknown = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
  return token && typeof token === "object" && held.has(token) ? token : undefined;
};

/** Issuance remains internal; public hosts may read/inherit only already-issued data. */
export const resultDataGraphOutputData = {
  issue<T extends object>(target: T, data: ResultDataGraphDataValue): T {
    const token = Object.freeze({});
    held.set(token, freezeAutomationStudioDatasetCaptureData(data));
    Object.defineProperty(target, key, { value: token, enumerable: true, configurable: true });
    return automationStudioDatasetCaptureData.stage(target, "processed");
  },
  of(value: unknown): ResultDataGraphDataValue | undefined {
    const token = tokenOf(value);
    return token === undefined ? undefined : held.get(token);
  },
  inherit<T extends object>(from: unknown, to: T): T {
    const token = tokenOf(from);
    if (token) Object.defineProperty(to, key, { value: token, enumerable: true, configurable: true });
    if (!token) delete (to as Record<symbol, unknown>)[key];
    return automationStudioDatasetCaptureData.stage(to, token ? "processed" : undefined);
  }
};
