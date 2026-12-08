import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCloudConfig } from "../../../config/index.ts";
import { renderCommerceConfig } from "../commerce-config.ts";

const file = fileURLToPath(new URL("../../../../examples/local-environments.config.json", import.meta.url));

describe("renderCommerceConfig", () => {
  it("writes a one-price plan inline and a browser-plus-seat plan as lines, as Core's file reads them", () => {
    const rendered = JSON.parse(renderCommerceConfig(parseCloudConfig(readFileSync(file, "utf8"), file))!) as { plans: Record<string, unknown> };
    expect(rendered.plans.browser).toEqual({ name: "Dedicated browser", priceId: "price_dedicated_browser_monthly", unit: "dedicated-browser", quantity: 1, grants: [{ key: "cloud.dedicated", allocation: "dedicated", capabilities: ["execute", "environment.dedicated"], regions: ["local"] }] });
    expect(rendered.plans.team).toEqual({
      name: "Team: two browsers and five seats",
      lines: [
        { priceId: "price_team_browser_monthly", unit: "dedicated-browser", quantity: 2, grants: [{ key: "cloud.dedicated", allocation: "dedicated", capabilities: ["execute", "environment.dedicated"], regions: ["local"] }] },
        { priceId: "price_team_seat_monthly", unit: "seat", quantity: 5, grants: [{ key: "seats", allocation: "control", capabilities: ["iam.organisation"], regions: [] }] }
      ]
    });
  });
});
