const frozen = new WeakSet<object>();

/** Freeze a private JSON tree iteratively, without copying the whole capture or consuming the call stack. */
export function freezeAutomationStudioDatasetCaptureData<T>(value: T): T {
  const pending: unknown[] = [value];
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== "object" || frozen.has(current)) continue;
    frozen.add(current);
    for (const key of Object.keys(current)) pending.push((current as Record<string, unknown>)[key]);
    Object.freeze(current);
  }
  return value;
}
