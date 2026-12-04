import type { JsonObject } from "../../../../core/index.ts";
import { environmentRouteFeatures } from "./features.ts";
import { ENVIRONMENT_ROUTE_SAMPLE as SAMPLE } from "./sample.ts";
import { ENVIRONMENT_ROUTE_VERSION } from "./version.ts";

/** One route state as a Flow node keeps it: samples of its hashed features, read back by `compareEnvironmentRouteSignatures`. */
export function environmentRouteSignature(state: JsonObject): JsonObject {
  const { controls, context } = environmentRouteFeatures(state);
  return { v: ENVIRONMENT_ROUTE_VERSION.signature, controls: controls.slice(0, SAMPLE.controls), count: controls.length, context: context.slice(0, SAMPLE.context) };
}
