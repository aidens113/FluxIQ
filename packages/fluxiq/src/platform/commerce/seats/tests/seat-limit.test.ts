import { expect, it } from "vitest";
import { grant } from "../../tests/fixtures.ts";
import { ORGANISATION_CAPABILITY, seatLimit } from "../index.ts";

const seats = (quantity?: number) => grant({ key: "seats", allocation: "control", capabilities: [ORGANISATION_CAPABILITY], regions: [], ...(quantity === undefined ? {} : { quantity }) });

it("sums the quantity of every grant carrying iam.organisation", () => {
  expect(seatLimit({ grants: [seats(3), seats(2)] })).toBe(5);
});

it("counts nothing for other grants, a seat grant without a quantity, or no grants", () => {
  expect(seatLimit({ grants: [grant(), grant({ key: "cloud.dedicated", allocation: "dedicated", capabilities: ["environment.dedicated"], quantity: 4 })] })).toBe(0);
  expect(seatLimit({ grants: [seats()] })).toBe(0);
  expect(seatLimit({ grants: [] })).toBe(0);
});
