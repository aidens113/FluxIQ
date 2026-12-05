import type { AutomationStudioGatewayTraceSecretInput } from "../types.ts";
import { AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT } from "./marker.ts";

/** One place a secret's value stands in a text: where, and the binding that may stand there in its place, if any. */
type Span = { start: number; end: number; binding: string | undefined };
/** One way a value can be written: the text, and the binding that gives it back exactly, if one does. */
type Form = { text: string; binding: string | undefined };

/**
 * The replacement of a run's secret inputs inside a text, built once for `secrets` and applied to many texts.
 *
 * Each occurrence of a secret's value becomes the binding to its input (`./marker.ts`), so the text reads the same
 * however the input is filled and gives the value back from the run that reads it. The value written escaped, as
 * JSON or an address writes it, is withheld too, as `unbindable`: a binding there would give back another text than
 * the one that stood there. So is a stretch where occurrences overlap, which no single binding gives back. A stretch
 * already inside a binding or an `unbindable` marker is left as it is, so a text withheld once reads the same when
 * withheld again. A text with no secret in it comes back unchanged.
 */
export function automationStudioGatewayTraceSecretInputsWithheld(secrets: readonly AutomationStudioGatewayTraceSecretInput[], unbindable: string): (text: string) => string {
  const forms = formsOf(secrets);
  if (forms.length === 0) return (text) => text;
  return (text) => {
    const markers = [...markersIn(text, unbindable)];
    const spans = forms
      .flatMap((form) => occurrences(text, form))
      .filter((span) => !markers.some((marker) => span.start >= marker.start && span.end <= marker.end))
      .sort((left, right) => left.start - right.start || right.end - left.end);
    if (spans.length === 0) return text;
    let result = "";
    let copiedTo = 0;
    let group = { ...spans[0]!, count: 1 };
    const close = (): void => {
      result += `${text.slice(copiedTo, group.start)}${group.count === 1 && group.binding !== undefined ? group.binding : unbindable}`;
      copiedTo = group.end;
    };
    for (const span of spans.slice(1)) {
      if (span.start < group.end) {
        group = { ...group, end: Math.max(group.end, span.end), count: group.count + 1 };
        continue;
      }
      close();
      group = { ...span, count: 1 };
    }
    close();
    return `${result}${text.slice(copiedTo)}`;
  };
}

/** Every form each secret's value can be written in, longest first, each once. */
function formsOf(secrets: readonly AutomationStudioGatewayTraceSecretInput[]): Form[] {
  const forms = new Map<string, Form>();
  for (const { name, text } of secrets) {
    if (text === "") continue;
    const binding = AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT.marker(name);
    const known = forms.get(text);
    // Two inputs that hold the same value: no binding can say which one stood there.
    forms.set(text, { text, binding: known === undefined || known.binding === binding ? binding : undefined });
    for (const escaped of [JSON.stringify(text).slice(1, -1), encodeURIComponent(text)]) {
      if (escaped !== text && !forms.has(escaped)) forms.set(escaped, { text: escaped, binding: undefined });
    }
  }
  return [...forms.values()].sort((left, right) => right.text.length - left.text.length);
}

/** Every occurrence of a form in `text`, overlapping ones included. */
function occurrences(text: string, form: Form): Span[] {
  const found: Span[] = [];
  for (let start = text.indexOf(form.text); start !== -1; start = text.indexOf(form.text, start + 1)) found.push({ start, end: start + form.text.length, binding: form.binding });
  return found;
}

/** Where the bindings and `unbindable` markers already in `text` stand. */
function* markersIn(text: string, unbindable: string): Generator<{ start: number; end: number }> {
  for (let start = text.indexOf(unbindable); start !== -1; start = text.indexOf(unbindable, start + unbindable.length)) yield { start, end: start + unbindable.length };
  yield* AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT.spans(text);
}
