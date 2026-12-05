// How a trace writes a run's secret input in place of its value: a binding to the input by its name, so
// what the run sent is known by which input it came from, and never by what that input held.

const PREFIX = "[secret input: ";
const SUFFIX = "]";
/** Every binding in a text: what stands between the prefix and the first closing bracket is the input's name. */
const BINDING = /\[secret input: ([^\]]+)\]/gu;
/** One binding, anywhere in a text. */
const ANY_BINDING = /\[secret input: [^\]]+\]/u;

export const AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT = Object.freeze({
  /** The binding written in place of the value of the secret input `name`. */
  marker(name: string): string {
    return `${PREFIX}${name}${SUFFIX}`;
  },
  /** `text` with each binding replaced by what `value` answers for its input's name; a binding it answers nothing for is left as it is. */
  bound(text: string, value: (name: string) => string | undefined): string {
    if (!text.includes(PREFIX)) return text;
    return text.replace(BINDING, (binding, name: string) => value(name) ?? binding);
  },
  /** Where each binding in `text` stands. */
  spans(text: string): { start: number; end: number }[] {
    return [...text.matchAll(BINDING)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
  },
  /** Whether `text` still holds a binding. */
  holdsBinding(text: string): boolean {
    return ANY_BINDING.test(text);
  }
});
