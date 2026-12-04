// One masked field, labelled with its input's name. What is typed is held by the field's own element and nothing else:
// never an attribute, never a label or a message, and gone on `clear()`.
//
// A password field holds one line and would drop the line breaks of a longer secret (a private key) without a word, so
// text pasted with line breaks goes into a masked field of several lines. JSON needs no such thing: a line break in it is
// only space. Each field says it is sensitive, so anything that reads a page (a recorder, a tool) withholds it too.

import { createElement } from "../dom/index.ts";
import type { SecretInputNeeded } from "./needed.ts";

/** A value read from a field, or why there is none yet. */
export type SecretFieldReading = { ok: true; value: unknown } | { ok: false; problem: string };

/** The mounted field. */
export type SecretInputField = {
  readonly element: HTMLElement;
  readonly name: string;
  read(): SecretFieldReading;
  /** Forgets what was typed, and goes back to one line. */
  clear(): void;
  busy(on: boolean): void;
};

const JSON_HINT = "Write it as JSON, the same as when this run started, with its secret values in place.";
const QUIET = { autocomplete: "off", autocapitalize: "off", spellcheck: "false", "data-sensitive": "true", "data-1p-ignore": "", "data-lpignore": "true" } as const;

let made = 0;

/** Creates the field for `needed`; `submit` is Enter in it. */
export function createSecretInputField(needed: SecretInputNeeded, submit: () => void): SecretInputField {
  const id = `fluxiq-secret-input-${(made += 1)}`;
  const line = createElement("input", { id, className: "secret-input", attrs: { type: "password", ...QUIET } });
  const label = createElement("label", { className: "secret-input-label", text: needed.name, attrs: { for: id } });
  const element = createElement("div", { className: "secret-input-field" }, [label, line]);
  let lines: HTMLTextAreaElement | undefined;
  let locked = false;
  if (needed.takes === "json") element.append(createElement("p", { className: "secret-input-hint", text: JSON_HINT }));

  /** Shows the masked field of several lines in place of the one line. */
  function widen(text: string): void {
    lines = createElement("textarea", { id, className: "secret-input secret-input-lines", attrs: { rows: "3", ...QUIET } });
    lines.value = text;
    lines.disabled = locked;
    line.value = "";
    line.id = "";
    element.insertBefore(lines, line);
    line.remove();
    lines.focus();
  }

  line.addEventListener("keydown", (event) => { if (event.key === "Enter") submit(); });
  line.addEventListener("paste", (event) => {
    if (needed.takes !== "text") return;
    const pasted = (event.clipboardData?.getData("text") ?? "").replace(/\r\n?/gu, "\n");
    // A line copied with the break after it is still one line.
    if (!pasted.replace(/\n+$/u, "").includes("\n")) return;
    event.preventDefault();
    widen(pasted);
  });

  return {
    element,
    name: needed.name,
    read() {
      const typed = (lines ?? line).value;
      if (typed === "") return { ok: false, problem: `Fill in ${needed.name} first.` };
      if (needed.takes === "text") return { ok: true, value: typed };
      try {
        return { ok: true, value: JSON.parse(typed) as unknown };
      } catch {
        // The parser's own words quote what was typed, so they are never said.
        return { ok: false, problem: `What is in ${needed.name} is not JSON. ${JSON_HINT}` };
      }
    },
    clear() {
      line.value = "";
      if (lines === undefined) return;
      lines.value = "";
      line.id = id;
      element.insertBefore(line, lines);
      lines.remove();
      lines = undefined;
    },
    busy(on) {
      locked = on;
      line.disabled = on;
      if (lines !== undefined) lines.disabled = on;
    }
  };
}
