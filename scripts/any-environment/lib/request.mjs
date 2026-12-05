// Readers for what one model request shows.
//
// A task's `simulate(request)` and `judge(request)` decide from the request alone, as a model does:
// the goal, the newest view with its ids, what Core answered the model's own earlier calls, the
// draft, and the tools on offer. Everything here reads the request and nothing else, so a decision
// made with these is the same before and after the engine is started again.

/** The goal as the model reads it: the FluxNode's goal with this run's inputs written in. */
export function goalOf(request) {
  const first = request?.context?.instructions?.instructions?.[0];
  return typeof first?.body === "string" ? first.body : "";
}

/**
 * The inputs a request's goal was written with, read back out of the goal by the FluxNode's own goal
 * text: `{ name: "the text written in" }`, every value as text. `undefined` when the request's goal
 * is not this FluxNode's. A secret input reads as the words Core wrote in its place.
 */
export function askedOf(request, node) {
  const words = (text) => text.replace(/\s+/gu, " ").trim();
  const pattern = words(node.spec.goal)
    .replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
    .replace(/\\\{([A-Za-z][A-Za-z0-9]*)\\\}/gu, "(?<$1>.+?)");
  const found = new RegExp(`^${pattern}$`, "u").exec(words(goalOf(request)));
  return found ? { ...found.groups } : undefined;
}

/** The ids of the tools this request offers. */
export function toolsOf(request) {
  return (request?.context?.evidenceLoop?.tools ?? []).map((tool) => tool.toolId);
}

/**
 * The newest view as text, one line per node. A decision request carries it as its current view; a
 * judge's request carries the views of the trail, and the newest of those is answered.
 */
export function viewOf(request) {
  const evidence = request?.context?.evidenceLoop?.evidence ?? [];
  const current = evidence.find((entry) => entry.toolId === "core.current_view");
  if (current) return (current.value?.groups ?? []).map((group) => group.value?.view ?? "").filter(Boolean).join("\n");
  const trail = request?.context?.resultSummary?.trail?.entries ?? [];
  const seen = trail.filter((entry) => typeof entry.found?.view === "string");
  return seen.at(-1)?.found.view ?? "";
}

/** The newest view's lines: `{ id, text, indent }`. A line that names no node (a folded run) has no id. */
export function linesOf(request) {
  return viewOf(request).split("\n").filter((line) => line.trim() !== "").map((line) => ({
    id: /^\s*\[([A-Za-z0-9]+)\]/u.exec(line)?.[1],
    text: line.trim(),
    indent: line.length - line.trimStart().length
  }));
}

/**
 * The id of the one node whose line shows every given text. Give enough of the line to name one
 * node, quotes included where a shorter name is the start of a longer one: `idOf(request, '"Kitchen lamp"')`.
 * It throws when no line or several lines show them, naming what it found.
 */
export function idOf(request, ...texts) {
  const found = linesOf(request).filter((line) => line.id && texts.every((text) => line.text.includes(text)));
  if (found.length === 1) return found[0].id;
  const wanted = texts.map((text) => JSON.stringify(text)).join(" and ");
  if (found.length === 0) throw new Error(`No line of the newest view shows ${wanted}. The view:\n${viewOf(request)}`);
  throw new Error(`${found.length} lines of the newest view show ${wanted}:\n${found.map((line) => line.text).join("\n")}`);
}

/**
 * What Core answered the model's own earlier decisions, oldest first:
 * `{ at, callId, kind, toolId, node, code, changed, detail, value, done }`. `at` is the decision's
 * number, or a list of numbers where Core wrote several alike as one row. `kind` is Core's own word
 * for the row (`call`, `call_refused`, `completion`, `look`, `unusable`), `value` is the answer the
 * request carries for that call, and `done` says the call ran and was not answered as a failure.
 */
export function answersOf(request) {
  const evidence = request?.context?.evidenceLoop?.evidence ?? [];
  const history = evidence.find((entry) => entry.toolId === "core.evidence_history")?.value;
  const fields = history?.fields ?? [];
  return (history?.rows ?? []).map((row) => {
    const read = Object.fromEntries(fields.map((field, index) => [field, row[index] ?? null]));
    const value = read.callId === null ? undefined : evidence.find((entry) => entry.callId === read.callId)?.value;
    return {
      at: read.at,
      callId: read.callId,
      kind: read.kind,
      toolId: read.toolId,
      node: read.actionId,
      code: read.code,
      changed: read.changed,
      detail: read.detail,
      value,
      done: read.kind === "call" && value?.ok !== false
    };
  });
}

/**
 * The view a call answered with, as the request carries it. Core shows each view once, in its current view, and leaves
 * a reference to it in the call's own answer (`runtime/llm/decision-context/current-view.ts`), so a call's view is
 * there only while it is the newest of its group; otherwise this is `""`, as a model would find it.
 */
export function viewAnsweredBy(request, answer) {
  const view = answer?.value?.view;
  if (typeof view === "string") return view;
  const reference = view?.["core.view_reference"];
  if (!reference) return "";
  const evidence = request?.context?.evidenceLoop?.evidence ?? [];
  const groups = evidence.find((entry) => entry.toolId === "core.current_view")?.value?.groups ?? [];
  const shown = groups.find((group) => group.callId === reference.callId && group.group === reference.group)?.value?.view;
  return typeof shown === "string" ? shown : "";
}

/** The draft Core is keeping of the Flow, as the request shows it: its steps, in order. */
export function draftOf(request) {
  const evidence = request?.context?.evidenceLoop?.evidence ?? [];
  return evidence.find((entry) => entry.toolId === "core.flow_draft")?.value?.steps ?? [];
}
