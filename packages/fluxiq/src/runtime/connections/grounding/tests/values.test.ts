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

  it("caches compiled currency regexes without changing behavior across repeated or reordered calls", () => {
    const RealRegExp = globalThis.RegExp;
    let compiledCount = 0;
    const SpyRegExp = new Proxy(RealRegExp, {
      construct(target, args, newTarget) {
        compiledCount += 1;
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg, args) {
        compiledCount += 1;
        return Reflect.apply(target, thisArg, args);
      }
    });
    globalThis.RegExp = SpyRegExp;

    try {
      expect(extractCurrencies("USD 12.50 and 9.00 EUR")).toEqual([
        { amount: 12.5, currency: "USD", raw: "USD 12.50" },
        { amount: 9, currency: "EUR", raw: "9.00 EUR" }
      ]);
      expect(extractCurrencies("15.25 GBP")).toEqual([
        { amount: 15.25, currency: "GBP", raw: "15.25 GBP" }
      ]);
      expect(extractCurrencies("Total 20 CAD", [])).toEqual([
        { amount: 20, currency: "CAD", raw: "20 CAD" }
      ]);
      expect(extractCurrencies("Total 20 usd", ["usd", "INVALID", "12"])).toEqual([
        { amount: 20, currency: "USD", raw: "20 usd" }
      ]);
      expect(compiledCount).toBe(0);

      // Unique custom code set compiles prefix + suffix exactly once, regardless of order/case/duplicates/invalid entries.
      expect(extractCurrencies("ZMW 10 and 25.50 RSD", ["zmw", "RSD", "bad!", "ZMW"])).toEqual([
        { amount: 10, currency: "ZMW", raw: "ZMW 10" },
        { amount: 25.5, currency: "RSD", raw: "25.50 RSD" }
      ]);
      expect(compiledCount).toBe(2);

      expect(extractCurrencies("RSD 7.00 and 19 ZMW", ["rsd", "zmw"])).toEqual([
        { amount: 7, currency: "RSD", raw: "RSD 7.00" },
        { amount: 19, currency: "ZMW", raw: "19 ZMW" }
      ]);
      expect(extractTypedValues("ZMW 42.00", { currencyCodes: ["RSD", "ZMW"] }).currencies).toEqual([
        { amount: 42, currency: "ZMW", raw: "ZMW 42.00" }
      ]);
      expect(compiledCount).toBe(2);

      // Repeated matchAll scans preserve regex state and handle overlapping symbol+code cleanly.
      expect(extractCurrencies("$10.00 USD")).toEqual([
        { amount: 10, currency: "USD", raw: "$10.00" }
      ]);
      expect(extractCurrencies("ZMW 1.25 | ZMW 2.50", ["ZMW", "RSD"])).toEqual([
        { amount: 1.25, currency: "ZMW", raw: "ZMW 1.25" },
        { amount: 2.5, currency: "ZMW", raw: "ZMW 2.50" }
      ]);
      expect(compiledCount).toBe(2);
    } finally {
      globalThis.RegExp = RealRegExp;
    }
  });
});
