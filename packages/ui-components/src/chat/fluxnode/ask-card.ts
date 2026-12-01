// The question a followed FluxNode run waits on the person for, in the dock above the status line:
// what it needs in the run's own words, and the two answers the run takes (`done` and `declined`).
// A press goes through `onAnswer`; a failed one says so and can be pressed again.

import { createElement } from "../../dom/index.ts";
import type { ChatResult } from "../ports/index.ts";
import type { FluxNodeQuestion } from "./follower.ts";

const FAILED = "Couldn't send your answer. Try again.";

const WORDS: Record<FluxNodeQuestion["need"], { done: string; declined: string }> = {
  confirm: { done: "Allow", declined: "Don't allow" },
  sign_in: { done: "Continue", declined: "Not now" },
  human_check: { done: "Continue", declined: "Not now" },
  other: { done: "Continue", declined: "Not now" }
};

/** The card; `update` shows the question, or hides the card on none. */
export function createRunAskCard(onAnswer: (question: FluxNodeQuestion, answer: "done" | "declined") => Promise<ChatResult<void>>) {
  let question: FluxNodeQuestion | null = null;
  let busy = false;
  let notice = "";
  const reason = createElement("p", { className: "chat-run-ask-reason" });
  const done = createElement("button", { className: "small-button", attrs: { type: "button", "data-action": "run-ask-done", "data-tone": "primary" } });
  const declined = createElement("button", { className: "small-button", attrs: { type: "button", "data-action": "run-ask-declined" } });
  const status = createElement("span", { className: "chat-run-ask-status", attrs: { role: "status", "aria-live": "polite" } });
  const buttons = createElement("div", { className: "chat-run-ask-buttons" });
  const element = createElement("div", { className: "chat-run-ask", hidden: true, attrs: { role: "group", "aria-label": "FluxIQ needs you" } });

  function render(): void {
    element.hidden = question === null;
    // Nothing of the card is in the chat while nothing is asked: no empty controls to read or focus.
    if (question === null) {
      element.replaceChildren();
      return;
    }
    if (element.childNodes.length === 0) {
      buttons.replaceChildren(done, declined);
      element.replaceChildren(reason, buttons, status);
    }
    const words = WORDS[question.need];
    reason.textContent = question.reason;
    done.textContent = words.done;
    declined.textContent = words.declined;
    done.disabled = busy;
    declined.disabled = busy;
    status.textContent = notice;
  }

  function press(answer: "done" | "declined"): void {
    const asked = question;
    if (asked === null || busy) return;
    busy = true;
    notice = "";
    render();
    void onAnswer(asked, answer).then((reply) => {
      busy = false;
      if (!reply.ok && question?.eventId === asked.eventId) notice = FAILED;
      render();
    });
  }

  done.addEventListener("click", () => press("done"));
  declined.addEventListener("click", () => press("declined"));
  return {
    element,
    update(next: FluxNodeQuestion | null): void {
      if (next?.eventId !== question?.eventId) notice = "";
      question = next;
      render();
    }
  };
}
