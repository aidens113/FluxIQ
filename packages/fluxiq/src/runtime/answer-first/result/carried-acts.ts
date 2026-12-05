// An attempt's acts as a result carries them. **Every lasting act stays** (D6): a
// result's empty list says nothing changed on the site, so an act whose words the
// contract refuses keeps its place in plainer words instead of being dropped, and an
// act whose state cannot be read is said as may have landed, never as not done.

import { parseAutomationStudioAttemptAct, type AutomationStudioAttemptAct } from "@fluxiq/contracts/automation";

/** Every act the attempt did, each in words the contract takes; none is left out however many there are. */
export function automationStudioAnswerFirstCarriedActs(acts: readonly AutomationStudioAttemptAct[]): { acts: AutomationStudioAttemptAct[] } {
  const given = Array.isArray(acts) ? acts : [];
  return { acts: given.map((act, index) => carried(act, index)) };
}

function carried(act: AutomationStudioAttemptAct, index: number): AutomationStudioAttemptAct {
  const whole = parseAutomationStudioAttemptAct(act);
  if (whole.ok) return whole.act;
  let safe: AutomationStudioAttemptAct = { id: `act.unreadable.${index + 1}`, what: "A change in the environment, in words that could not be kept", where: "In the environment", classes: [], state: "may_have_landed" };
  // Each field of the given act that the contract takes, on its own.
  const fields = typeof act === "object" && act !== null ? Object.entries(act) : [];
  for (const [key, value] of fields) {
    const tried = parseAutomationStudioAttemptAct({ ...safe, [key]: value });
    if (tried.ok) safe = tried.act;
  }
  return safe;
}
