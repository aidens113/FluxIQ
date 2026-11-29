const KEY = Symbol("dataset capture presentation stage");
const held = new WeakMap<object, "read" | "processed">();

function of(value: unknown): "read" | "processed" | undefined {
  if (!value || typeof value !== "object") return undefined;
  const token: unknown = Object.getOwnPropertyDescriptor(value, KEY)?.value;
  return token && typeof token === "object" ? held.get(token) : undefined;
}

function attach<T extends object>(target: T, stage: "read" | "processed" | undefined): T {
  if (stage === undefined) {
    Reflect.deleteProperty(target, KEY);
    return target;
  }
  const token = Object.freeze({});
  held.set(token, stage);
  Object.defineProperty(target, KEY, { value: token, enumerable: true, configurable: true });
  return target;
}

/** Backend-only disclosure authority; serialized stage annotations are never capabilities. */
export const automationStudioDatasetCaptureStage = {
  of,
  attach,
  inherit<T extends object>(from: unknown, to: T): T { return attach(to, of(from)); },
  owns(value: object, key: PropertyKey): boolean { return key === KEY && of(value) !== undefined; }
};
