import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanChoiceView, type PlanChoiceState } from "../plan-choice";

const plans = [{ id: "team", name: "Team", lines: [{ unit: "dedicated-browser" as const, quantity: 2 }, { unit: "seat" as const, quantity: 5 }] }];

function choice(overrides: Partial<PlanChoiceState>): PlanChoiceState {
  return { status: { ok: true, plans, account: { state: "none", dedicatedEnvironments: 0, seats: 0, openCheckout: null } }, needsPlan: true, busyPlanId: null, failure: null, choose: async () => undefined, ...overrides };
}

describe("PlanChoiceView", () => {
  it("offers each plan in words, with a primary Choose when a plan is needed", () => {
    const html = renderToStaticMarkup(<PlanChoiceView choice={choice({})} returned={null} />);
    expect(html).toContain("Team");
    expect(html).toContain("2 dedicated browsers and 5 seats");
    expect(html).toContain("button-primary");
    expect(html).toContain("You have no plan yet");
  });

  it("reads while loading, and asks for sign in on a 401", () => {
    expect(renderToStaticMarkup(<PlanChoiceView choice={choice({ status: null })} returned={null} />)).toContain("Reading your plans");
    expect(renderToStaticMarkup(<PlanChoiceView choice={choice({ status: { ok: false, status: 401, error: "x" } })} returned={null} />)).toContain("Sign in to choose a plan.");
    expect(renderToStaticMarkup(<PlanChoiceView choice={choice({ status: { ok: false, status: 500, error: "Boom" } })} returned={null} />)).toContain("Could not read your plans");
  });

  it("says what Checkout's return means, and a failed start", () => {
    expect(renderToStaticMarkup(<PlanChoiceView choice={choice({})} returned="success" />)).toContain("payment is being confirmed");
    expect(renderToStaticMarkup(<PlanChoiceView choice={choice({})} returned="cancel" />)).toContain("Nothing was charged");
    expect(renderToStaticMarkup(<PlanChoiceView choice={choice({ failure: "The payment provider did not answer." })} returned={null} />)).toContain("did not answer");
  });

  it("disables Choose with no billing account of its own", () => {
    const html = renderToStaticMarkup(<PlanChoiceView choice={choice({ status: { ok: true, plans, account: null }, needsPlan: false })} returned={null} />);
    expect(html).toContain("no billing account of its own");
    expect(html).toContain("disabled");
  });
});
