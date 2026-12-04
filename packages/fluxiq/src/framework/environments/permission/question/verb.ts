/** The plain words an act takes when its action's name has none. */
const PLAIN = "run";

/** An action's name as the one or two plain words a question says it by (`send_note` is "send note"). */
export function environmentQuestionVerb(actionName: string): string {
  const words = actionName.toLowerCase().split(/[^a-z]+/u).filter((word) => word.length >= 2 && word.length <= 20).slice(0, 2);
  return words.length === 0 ? PLAIN : words.join(" ");
}
