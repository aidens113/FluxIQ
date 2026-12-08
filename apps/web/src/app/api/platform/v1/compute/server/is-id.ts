const ID = /^[A-Za-z0-9._:-]{1,128}$/u;

/** Whether `value` is a plain identifier (a host, token, pool or account id): 1 to 128 safe characters. */
export function isId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}
