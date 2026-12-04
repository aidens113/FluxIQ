// The form that gives a run its secret inputs again (`FluxNodeRunResult.secretInputsNeeded`): one masked field per input
// Core asks for, and one button that sends them once. Every client mounts this one form, so there is one place that holds
// what a person types.
//
// **What is typed is never kept.** It is held by the fields alone, read on the press, handed to `send` once, and the
// fields are emptied before `send` is even awaited, whatever it answers; `clear()` empties them too, for a host that takes
// the form off the screen. No value reaches a label, a message, an attribute or anything the host stores: a refusal shows
// the sentence the host answered with, which is Core's own and names inputs only.
//
// A press with a field empty, or JSON that does not read, sends nothing and says which; nothing left the form, so the
// fields keep what is in them.

import { createElement } from "../dom/index.ts";
import { createSecretInputField, type SecretInputField } from "./field.ts";
import type { SecretInputNeeded } from "./needed.ts";

/** How a press came out: carried on, or refused, with the sentence a person reads. */
export type SecretInputsAnswer = { ok: true } | { ok: false; sentence: string };

/** What the form needs. */
export type SecretInputsFormOptions = {
  /** Sends the inputs, by name, once. It must keep none of them. */
  send(inputs: Record<string, unknown>): Promise<SecretInputsAnswer>;
};

/** The mounted form. */
export type SecretInputsForm = {
  readonly element: HTMLElement;
  /** Asks for `needed` under a button saying `words`; hidden and emptied when nothing is needed. The same inputs asked for again keep the fields as they are. */
  show(needed: readonly SecretInputNeeded[] | undefined, words: string): void;
  /** Forgets what was typed: call it as the form leaves the screen. */
  clear(): void;
};

/** Creates the form; nothing shows until `show` asks for something. */
export function createSecretInputsForm(options: SecretInputsFormOptions): SecretInputsForm {
  const list = createElement("div", { className: "secret-inputs-fields" });
  const button = createElement("button", { className: "small-button secret-inputs-send", attrs: { type: "button", "data-action": "give-secret-inputs", "data-tone": "primary" } });
  const said = createElement("p", { className: "secret-inputs-said", hidden: true });
  const element = createElement("div", { className: "secret-inputs", hidden: true, attrs: { role: "group", "aria-label": "Secret inputs" } }, [list, button, said]);
  let fields: SecretInputField[] = [];
  let shown = "";
  let sending = false;

  function say(text: string, tone: "error" | "ok"): void {
    said.textContent = text;
    said.hidden = text === "";
    said.setAttribute("role", tone === "error" ? "alert" : "status");
    said.setAttribute("data-tone", tone);
  }

  function busy(on: boolean): void {
    sending = on;
    button.disabled = on;
    for (const field of fields) field.busy(on);
  }

  function clear(): void {
    for (const field of fields) field.clear();
  }

  async function press(): Promise<void> {
    if (sending) return;
    // Own, enumerable properties whatever an input is called, "__proto__" included.
    const inputs: Record<string, unknown> = {};
    for (const field of fields) {
      const read = field.read();
      if (!read.ok) return say(read.problem, "error");
      Object.defineProperty(inputs, field.name, { value: read.value, enumerable: true, writable: true, configurable: true });
    }
    const answering = send(inputs);
    clear();
    busy(true);
    say("", "ok");
    const answer = await answering;
    busy(false);
    say(answer.ok ? "Carrying on." : answer.sentence, answer.ok ? "ok" : "error");
  }

  async function send(inputs: Record<string, unknown>): Promise<SecretInputsAnswer> {
    try {
      return await options.send(inputs);
    } catch {
      return { ok: false, sentence: "Something went wrong. Try again." };
    }
  }

  button.addEventListener("click", () => void press());

  return {
    element,
    show(needed, words) {
      button.textContent = words;
      const asked = needed === undefined || needed.length === 0 ? "" : JSON.stringify(needed.map(({ name, takes }) => [name, takes]));
      if (asked === shown) return;
      clear();
      shown = asked;
      say("", "ok");
      fields = asked === "" ? [] : needed!.map((each) => createSecretInputField(each, () => void press()));
      for (const field of fields) field.busy(sending);
      list.replaceChildren(...fields.map((field) => field.element));
      element.hidden = asked === "";
    },
    clear
  };
}
