// The answer turn, mounted: one task attempt's result on FluxIQ's side of the chat.
//
//   Found 10 of 10                                  [tick] Checked
//   [ columns | first 5 rows ]                      Show all 10 · CSV · JSON
//   On the site: I recorded no changes
//   Checked: ...      From: pages on site · time · cost
//   Saved for next time.        [Run again] [What I did]
//
// The element lives as long as the attempt. The card inside is redrawn only when what it
// says changes (the model, or what the last press said), so a re-read that changes nothing
// changes nothing on screen, "Show all" stays open, and a focused button keeps its focus
// across a redraw. All text goes in through `textContent`. Secret inputs a run needs given
// again are typed into a form the card keeps across its redraws; no redraw ever holds a value.

import { createElement } from "../../../dom/index.ts";
import { createSecretInputsForm } from "../../../secret-inputs/index.ts";
import type { ChatTaskOutcome } from "../../ports/index.ts";
import type { AnswerHost } from "./host.ts";
import { answerBody } from "./body.ts";
import { answerFoot } from "./foot.ts";
import { answerHead } from "./head.ts";
import { createAnswerHandlers } from "./handlers.ts";
import { createHumannessSection } from "./humanness-section.ts";
import { answerModel } from "../model/index.ts";
import type { AnswerState } from "./state.ts";
import type { AnswerModel } from "../model/index.ts";

/** The mounted answer turn. */
export type AnswerView = {
  readonly element: HTMLElement;
  /** Shows `outcome`. Answers false when it has no answer turn (still working), and the element should not be placed. */
  update(outcome: ChatTaskOutcome): boolean;
  /** Forgets what was typed into it: call it as the turn leaves the screen. */
  clear(): void;
};

/** The `data-action` of the button that has focus inside `root`, to give it back after a redraw. */
function focusedAction(root: HTMLElement): string | null {
  const active = (globalThis as { document?: { activeElement?: unknown } }).document?.activeElement;
  for (const button of root.querySelectorAll("button")) if (button === active) return button.getAttribute("data-action");
  return null;
}

/** Puts `parts` in `card`, keeping `kept` (the secret inputs, the humanness section) where they are, last, so a field or slider keeps its focus and what it holds. */
function place(card: HTMLElement, parts: HTMLElement[], kept: readonly HTMLElement[]): void {
  for (const child of Array.from(card.children)) if (!kept.includes(child as HTMLElement)) child.remove();
  let next: HTMLElement | null = null;
  for (const element of [...kept].reverse()) {
    if (element.parentNode !== card) card.insertBefore(element, next);
    next = element;
  }
  for (const part of parts) card.insertBefore(part, next);
}

function refocus(root: HTMLElement, action: string | null): void {
  if (action === null) return;
  for (const button of root.querySelectorAll("button")) if (button.getAttribute("data-action") === action && !button.disabled) button.focus();
}

/** Creates the view for an answer turn; `host` carries the results port and the callbacks. */
export function createAnswerView(host: AnswerHost = {}): AnswerView {
  const card = createElement("div", { className: "answer-card", attrs: { role: "group", "aria-label": "Answer" } });
  const element = createElement("li", { className: "chat-entry answer-turn", attrs: { "data-author": "fluxiq" } }, [card]);
  const state: AnswerState = { expanded: false, busy: undefined, status: undefined };
  let model: AnswerModel | undefined;
  let drawn = "";
  const handlers = createAnswerHandlers({ host, model: () => model, state, redraw: () => draw() });
  const secrets = createSecretInputsForm({ send: handlers.giveSecrets });
  const humanness = host.taskSettings === undefined ? undefined : createHumannessSection(host.taskSettings);

  function draw(): void {
    if (model === undefined) return;
    const signature = JSON.stringify([model, state]);
    if (signature === drawn) return;
    drawn = signature;
    secrets.show(model.giveSecrets?.needed, model.giveSecrets?.words ?? "Carry on");
    const focus = focusedAction(card);
    const canExport = model.canExport && host.results !== undefined;
    place(card, [...answerHead(model), ...answerBody(model, state, handlers, canExport), ...answerFoot(model, state, host, handlers)], [...(model.giveSecrets === undefined ? [] : [secrets.element]), ...(humanness === undefined ? [] : [humanness.element])]);
    element.setAttribute("data-kind", model.kind);
    element.setAttribute("data-attempt-id", model.attemptId);
    refocus(card, focus);
  }

  return {
    element,
    update(outcome) {
      model = answerModel(outcome, { reportsSpend: host.results?.reportsSpend !== false, canAddBudget: typeof host.results?.addBudgetAndCarryOn === "function", nowMs: (host.now ?? Date.now)() });
      if (model !== undefined) humanness?.show({ projectId: model.projectId, taskId: model.taskId });
      if (model === undefined) secrets.clear();
      draw();
      return model !== undefined;
    },
    clear: () => secrets.clear()
  };
}
