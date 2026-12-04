import type { EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { environmentHeldSpans } from "./held-spans.ts";

/** The parts of an answer that carry a client's own text. */
type ClientText = { message?: string | undefined; error?: string | undefined; data?: unknown; failure?: AutomationStudioFailureRecord | undefined };

/** What stands where a value the model is not shown stood in a client's text. */
const WITHHELD = "[withheld]";

/**
 * A client's answer as a model may read it: the one screening every place
 * client text reaches model evidence goes through (a live call, a replayed
 * step, the no-model dispatcher, failure records and an action's `data`).
 *
 * Where a text repeats a held value (`environmentClientHeldValues`) as a whole
 * token or run of tokens, that span alone is replaced, and the rest of what the
 * client said stands: free text (`message`, every string, number and key in
 * `data`, a failure's `expected` and `actual`). A machine code (`error`, a
 * failure's `code`) has no words to keep, so one that repeats a held value
 * becomes `code`, the result's own, and stays a code Core can read. Text that
 * holds none is kept exactly as it is, and every other field passes through.
 */
export function screenEnvironmentClientAnswer<Answer extends ClientText>(answer: Answer, held: EnvironmentHeldValues, code: string): Answer {
  const { message, error, data, failure } = answer;
  const spans = environmentHeldSpans(held, [message, error, failure?.code, failure?.expected, failure?.actual, ...textsIn(data)].filter((text) => typeof text === "string"));
  const text = (value: string): string => {
    const found = spans(value);
    if (found.spans.length === 0) return value;
    let out = "";
    let from = 0;
    for (const span of found.spans) {
      out += `${found.normalised.slice(from, span.from)}${WITHHELD}`;
      from = span.to;
    }
    return out + found.normalised.slice(from);
  };
  const machine = (value: string): string => (spans(value).spans.length > 0 ? code : value);
  const screened: ClientText = { ...answer };
  if (typeof message === "string") screened.message = text(message);
  if (typeof error === "string") screened.error = machine(error);
  if (data !== undefined) screened.data = screenData(data, text);
  if (failure !== undefined) {
    screened.failure = {
      ...failure,
      ...(typeof failure.code === "string" ? { code: machine(failure.code) } : {}),
      ...(typeof failure.expected === "string" ? { expected: text(failure.expected) } : {}),
      ...(typeof failure.actual === "string" ? { actual: text(failure.actual) } : {})
    };
  }
  return screened as Answer;
}

/** Every string, key and number in a JSON value, as text. */
function textsIn(data: unknown): string[] {
  const texts: string[] = [];
  const visited = new WeakSet<object>();
  const left: unknown[] = [data];
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value === "string") texts.push(value);
    else if (typeof value === "number") texts.push(String(value));
    if (typeof value !== "object" || value === null || visited.has(value)) continue;
    visited.add(value);
    if (!Array.isArray(value)) for (const key of Object.keys(value)) texts.push(key);
    for (const item of Object.values(value)) left.push(item);
  }
  return texts;
}

/** Every string, number and key in a JSON value screened; a key that became another's is numbered, so none is lost. */
function screenData(data: unknown, text: (value: string) => string): unknown {
  // Each object's screened one, made before what it holds is: one held twice, or by itself, is still one.
  const done = new WeakMap<object, unknown>();
  // What is made and still to fill: a list rather than calls inside calls, so depth never matters.
  const left: { from: object; into: unknown[] | Record<string, unknown> }[] = [];
  const screened = (value: unknown): unknown => {
    if (typeof value === "string") return text(value);
    if (typeof value === "number") return text(String(value)) === String(value) ? value : text(String(value));
    if (typeof value !== "object" || value === null) return value;
    if (done.has(value)) return done.get(value);
    const into: unknown[] | Record<string, unknown> = Array.isArray(value) ? [] : {};
    done.set(value, into);
    left.push({ from: value, into });
    return into;
  };
  const whole = screened(data);
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    const { from, into } = next;
    if (Array.isArray(into)) for (const item of from as unknown[]) into.push(screened(item));
    else fill(into, from, text, screened);
  }
  return whole;
}

/** Fills a record with another's screened members. */
function fill(record: Record<string, unknown>, from: object, text: (value: string) => string, screened: (value: unknown) => unknown): void {
  const taken = new Map<string, number>();
  for (const [key, item] of Object.entries(from)) {
    const said = text(key);
    let name = said;
    for (let count = taken.get(said) ?? 1; Object.hasOwn(record, name); ) {
      count += 1;
      taken.set(said, count);
      name = `${said} #${count}`;
    }
    Object.defineProperty(record, name, { value: screened(item), enumerable: true, writable: true, configurable: true });
  }
}
