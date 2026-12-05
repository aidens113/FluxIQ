// What the model is told `core.full_page` does, and how page deliveries read (D3, D5, D6).
//
// Its own file so the tool descriptions can be reviewed together (t235). It is
// in the tool list, which sits in the request's head and never changes mid-run,
// so how a delivery reads is said here once rather than in every result. Held
// to the loop's 2,000 characters (`../evidence-loop-decision.ts`). Generic
// words only: no site, product or task (`scripts/check/model-text.mjs`
// downstream).

export const AUTOMATION_STUDIO_LLM_FULL_PAGE_DESCRIPTION =
  "The whole view the work is on, as it stands now. You never need to ask what a view looks like: every result that ran on a view names its delivery (shown whole or changes, in core.page_window; unchanged true when nothing changed), and the core.page_window entry after the results holds the views as they stand, the view the work is on last (current true). "
  + "A view comes whole the first time this run meets it, and after that only what changed on it, each delivery under its call (since names the delivery it is told against). In changes, a line after \"- \" left the view, after \"+ \" arrived, and after \"~ \" now reads as shown; each group follows the unchanged line before it. "
  + "The views held at once stay within a view budget: a delivery no longer there was replaced by a newer whole delivery of that view, a view under letGo was let go for newer views and comes whole again when the work returns to it, and the rows a read returned stay in view whichever view is held. "
  + "Call it with no part to capture the view again whole, including hidden elements and their attributes, which no other result shows; later changes are told against this capture. "
  + "A delivery longer than the view budget is sent in parts and says how many lines are left: call it with part set to a number for that part of the current view's latest delivery in parts, without capturing again. "
  + "It reads only: it changes nothing on the view and is never a step of the Flow.";
