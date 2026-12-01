import { environmentTextHoldsValue, screenEnvironmentText, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";

/** The parts of an answer that carry a client's own text. */
type ClientText = { message?: string | undefined; error?: string | undefined; data?: unknown; failure?: AutomationStudioFailureRecord | undefined };

/**
 * A client's answer as a model may read it: the one screening every place
 * client text reaches model evidence goes through (a live call, a replayed
 * step, the no-model dispatcher, failure records and an action's `data`).
 *
 * A text that holds a held value (`environmentClientHeldValues`) as a whole
 * token is replaced whole, never edited in part, so nothing shows the value or
 * where it stood: free text (`message`, every string in `data`, a failure's
 * `expected` and `actual`) becomes the fixed withheld sentence with `code`, the
 * result's own code; a machine code (`error`, a failure's `code`) becomes
 * `code` itself, so it stays a code Core can read. Text that holds none is
 * kept as it is. Every other field passes through unchanged.
 */
export function screenEnvironmentClientAnswer<Answer extends ClientText>(answer: Answer, held: EnvironmentHeldValues, code: string): Answer {
  const text = (value: string): string => screenEnvironmentText(value, held, code);
  const machine = (value: string): string => (environmentTextHoldsValue(value, held) ? code : value);
  const screened: ClientText = { ...answer };
  if (typeof answer.message === "string") screened.message = text(answer.message);
  if (typeof answer.error === "string") screened.error = machine(answer.error);
  if (answer.data !== undefined) screened.data = screenData(answer.data, text, new WeakMap());
  if (answer.failure !== undefined) {
    const failure: AutomationStudioFailureRecord = { ...answer.failure };
    if (typeof failure.code === "string") failure.code = machine(failure.code);
    if (typeof failure.expected === "string") failure.expected = text(failure.expected);
    if (typeof failure.actual === "string") failure.actual = text(failure.actual);
    screened.failure = failure;
  }
  return screened as Answer;
}

/** Every string in a JSON value screened, keys included (a key that holds a value is renamed to the sentence, numbered when several are). */
function screenData(value: unknown, text: (value: string) => string, done: WeakMap<object, unknown>): unknown {
  if (typeof value === "string") return text(value);
  if (typeof value !== "object" || value === null) return value;
  if (done.has(value)) return done.get(value);
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    done.set(value, items);
    for (const item of value) items.push(screenData(item, text, done));
    return items;
  }
  const record: Record<string, unknown> = {};
  done.set(value, record);
  for (const [key, item] of Object.entries(value)) {
    let name = text(key);
    for (let count = 2; name !== key && Object.hasOwn(record, name); count += 1) name = `${text(key)} #${count}`;
    record[name] = screenData(item, text, done);
  }
  return record;
}
