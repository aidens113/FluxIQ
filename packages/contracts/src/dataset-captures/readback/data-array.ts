/** A dense JSON array whose indexes cannot invoke user code. */
export function captureReadbackDataArray(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const descriptors = Object.getOwnPropertyDescriptors(value as object);
  const length = descriptors.length?.value as unknown;
  if (!Number.isSafeInteger(length) || typeof length !== "number" || length < 0 || Reflect.ownKeys(descriptors).length !== length + 1) return undefined;
  const result: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = descriptors[String(index)];
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return undefined;
    result.push(descriptor.value);
  }
  return result;
}
