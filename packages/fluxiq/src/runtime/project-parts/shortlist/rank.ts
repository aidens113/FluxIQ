// Which saved parts the opening look offers (the subflow library, "Detection", first rung).
// Pure: the library's reader hands over its candidates and this orders and screens them.
//
// **Order.** Parts on the origin the build starts on come first, then the rest; inside each, a
// part the person's words matched comes before one they did not, best match first. Every offerable
// part is offered while the list fits the model-view allowance; past it the best that fit, and `leftOut` says so.
//
// **Never offered.** A part with a lasting act that has not been proven (a card's trust:
// unproven, with lasting classes), and a part whose lasting classes are not all within what
// was asked: both would make a lasting act the person did not ask for one offer away.
import type { AutomationStudioSubflowCard } from "@fluxiq/contracts/automation";
import { MODEL_VIEW_ALLOWANCE_TOKENS, MODEL_VIEW_LEFT_OUT_SAID_TOKENS, modelViewFirst, modelViewLeftOutSaid } from "../../model-presentation/index.ts";
import { AUTOMATION_STUDIO_KNOWN_PARTS_NOTE } from "./words.ts";
import type { AutomationStudioKnownPart, AutomationStudioKnownPartCandidate, AutomationStudioKnownParts } from "./types.ts";

/** Whether this card may be offered at all, whatever the person's words matched. */
export function automationStudioPartOfferable(card: AutomationStudioSubflowCard, askedClasses: readonly string[]): boolean {
  if (card.lastingClasses.length === 0) return true;
  if (card.trust.tier === "unproven") return false;
  return card.lastingClasses.every((lasting) => askedClasses.includes(lasting));
}

/** The shortlist, or undefined when nothing can be offered: a project with no such part sees nothing added. */
export function automationStudioKnownPartsOf(input: {
  candidates: readonly AutomationStudioKnownPartCandidate[];
  /** The origin of where the build starts, when it was told. */
  startOrigin?: string | undefined;
  /** The lasting classes the person's request allows. */
  askedClasses: readonly string[];
}): AutomationStudioKnownParts | undefined {
  const seen = new Set<string>();
  const offered = input.candidates
    .map((candidate, order) => ({ ...candidate, order }))
    .filter(({ card }) => {
      if (seen.has(card.partId)) return false;
      seen.add(card.partId);
      return automationStudioPartOfferable(card, input.askedClasses);
    });
  const onStart = (card: AutomationStudioSubflowCard) => (input.startOrigin !== undefined && card.sites.includes(input.startOrigin) ? 0 : 1);
  offered.sort((left, right) => onStart(left.card) - onStart(right.card) || (left.textRank ?? Infinity) - (right.textRank ?? Infinity) || left.order - right.order);
  const { shown: parts, leftOut } = modelViewFirst(offered.map(({ card }) => knownPartOf(card)), MODEL_VIEW_ALLOWANCE_TOKENS - MODEL_VIEW_LEFT_OUT_SAID_TOKENS);
  return parts.length ? { note: AUTOMATION_STUDIO_KNOWN_PARTS_NOTE, parts, ...(leftOut ? { leftOut, leftOutSaid: modelViewLeftOutSaid(leftOut, "saved parts") } : {}) } : undefined;
}

function knownPartOf(card: AutomationStudioSubflowCard): AutomationStudioKnownPart {
  return {
    partId: card.partId,
    version: card.version,
    name: card.name,
    purpose: card.purpose,
    sites: [...card.sites],
    inputs: card.inputs.map((port) => ({ ...port })),
    outputs: card.outputs.map((port) => ({ ...port })),
    fixedValues: [...card.fixedValues],
    lastingClasses: [...card.lastingClasses],
    trust: card.trust.tier
  };
}
