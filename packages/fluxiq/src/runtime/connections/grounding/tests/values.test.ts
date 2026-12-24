import { describe, expect, it } from "vitest";
import {
  extractCounts,
  extractCurrencies,
  extractIsoDates,
  extractPercents,
  extractRatings,
  extractTypedValues
} from "../index.ts";

describe("grounding/values", () => {
  it("extracts currency symbols and ISO currency codes", () => {
    expect(extractCurrencies("$12.50")).toEqual([
      { amount: 12.5, currency: "USD", raw: "$12.50" }
    ]);
    expect(extractCurrencies("USD 9.00 | EUR 15 | GBP 20.99")).toEqual([
      { amount: 9, currency: "USD", raw: "USD 9.00" },
      { amount: 15, currency: "EUR", raw: "EUR 15" },
      { amount: 20.99, currency: "GBP", raw: "GBP 20.99" }
    ]);
    expect(extractCurrencies("Total: €1,250.75 and 45.00 CAD")).toEqual([
      { amount: 1250.75, currency: "EUR", raw: "€1,250.75" },
      { amount: 45, currency: "CAD", raw: "45.00 CAD" }
    ]);
  });

  it("extracts fraction and star ratings without confusing ISO dates", () => {
    expect(extractRatings("Rated 4.5/5")).toEqual([
      { value: 4.5, scale: 5, raw: "4.5/5" }
    ]);
    expect(extractRatings("4.5 stars (120 reviews)")).toEqual([
      { value: 4.5, scale: 5, raw: "4.5 stars" }
    ]);
    expect(extractRatings("8.5 out of 10")).toEqual([
      { value: 8.5, scale: 10, raw: "8.5 out of 10" }
    ]);
    expect(extractRatings("Published 2026/12/05")).toEqual([]);
  });

  it("extracts percentages", () => {
    expect(extractPercents("Save 25% today (12.5 percent extra)")).toEqual([
      { value: 25, raw: "25%" },
      { value: 12.5, raw: "12.5 percent" }
    ]);
  });

  it("extracts labeled and unit-qualified numeric counts with lemmatized units", () => {
    expect(extractCounts("Qty: 2")).toEqual([
      { value: 2, unit: "qty", raw: "Qty: 2" }
    ]);
    expect(extractCounts("3 items in cart, 12 entries remaining")).toEqual([
      { value: 3, unit: "item", raw: "3 items" },
      { value: 12, unit: "entry", raw: "12 entries" }
    ]);
  });

  it("extracts valid ISO dates and rejects invalid calendar dates", () => {
    expect(extractIsoDates("Shipped 2026-12-23, invalid 2026-02-29, leap 2024-02-29")).toEqual([
      { isoDate: "2026-12-23", year: 2026, month: 12, day: 23, raw: "2026-12-23" },
      { isoDate: "2024-02-29", year: 2024, month: 2, day: 29, raw: "2024-02-29" }
    ]);
  });

  it("extracts date-times and file extensions and uses model currency codes", () => {
    const values = extractTypedValues("Updated 2026-12-24T09:30:15-07:00; report.pdf; BGN 12.50", { currencyCodes: ["BGN"] });
    expect(values.dateTimes).toEqual([{ isoDateTime: "2026-12-24T09:30:15-07:00", raw: "2026-12-24T09:30:15-07:00" }]);
    expect(values.fileExtensions).toEqual([{ extension: "pdf", raw: "report.pdf" }]);
    expect(values.currencies).toEqual([{ amount: 12.5, currency: "BGN", raw: "BGN 12.50" }]);
  });

  it("extracts all value categories together deterministically", () => {
    const extracted = extractTypedValues(
      "Ceramic Mug $12.50 - 4.5/5 - 25% off - Qty: 2 - 3 items - 2026-12-23"
    );
    expect(extracted.currencies).toHaveLength(1);
    expect(extracted.ratings).toHaveLength(1);
    expect(extracted.percents).toHaveLength(1);
    expect(extracted.counts).toHaveLength(2);
    expect(extracted.dates).toHaveLength(1);
  });
});
