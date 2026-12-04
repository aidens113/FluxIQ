import type { AutomationStudioActionQuestionTarget } from "./target.ts";
import type { AutomationStudioActionQuestionValue } from "./value.ts";

/** How much of one value a question shows. The rest is counted, and no target's name is ever cut. */
const VALUE_SHOWN = 600;
/** How much of all the values together. Past it the rest are counted. */
const VALUES_SHOWN = 6_000;

/**
 * What an act is on and with, in a question's words: every target, each with its
 * place in the act where there is more than one, then every value. A name or a
 * value stands in quotes of its own, so none reads as another part of the
 * question.
 */
export function automationStudioActionQuestionWords(targets: readonly AutomationStudioActionQuestionTarget[], values: readonly AutomationStudioActionQuestionValue[]): string {
  const on = targets.map((target) => `${targetWords(target)}${targets.length > 1 ? ` (${plain(target.role)})` : ""}`);
  const said: string[] = [];
  let length = 0;
  for (const value of values) {
    const words = valueWords(value);
    if (length + words.length > VALUES_SHOWN) break;
    length += words.length;
    said.push(words);
  }
  const more = values.length - said.length;
  if (more > 0) said.push(`${more} more ${more === 1 ? "value" : "values"}`);
  return `${listed(on)}${said.length === 0 ? "" : `${on.length === 0 ? "" : " "}with ${listed(said)}`}`;
}

function targetWords({ kind, name, within, later }: AutomationStudioActionQuestionTarget): string {
  if (later === true) return `the ${plain(kind)} of each row`;
  const where = within === undefined ? "" : ` in ${quoted(within)}`;
  if (name !== undefined) return `${quoted(name)}${where}`;
  return `${/^[aeiou]/iu.test(plain(kind)) ? "an" : "a"} ${plain(kind)}${where === "" ? " with no name" : where}`;
}

function valueWords(value: AutomationStudioActionQuestionValue): string {
  if ("left" in value) return `${plain(value.name)} (${value.left === "later" ? "set when it runs" : "not shown here"})`;
  const whole = plain(value.value);
  const shown = [...whole].slice(0, VALUE_SHOWN).join("");
  const rest = [...whole].length - [...shown].length;
  return `${plain(value.name)} "${marks(shown)}"${rest > 0 ? ` and ${rest} more characters` : ""}`;
}

function listed(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
}

function quoted(text: string): string {
  return `"${marks(plain(text))}"`;
}

/** The text without the mark that would end its quotes. */
function marks(text: string): string {
  return text.replace(/["\u201c\u201d]/gu, "'");
}

/** One line, with nothing markup or a control character could hide in. */
function plain(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\s]+/gu, " ").replaceAll("<", "\u2039").replaceAll(">", "\u203a").trim();
}
