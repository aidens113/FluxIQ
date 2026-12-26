import { describe, expect, it } from "vitest";
import {
  extractAbbreviatedNumbers,
  extractCounts,
  extractCurrencies,
  extractDates,
  extractDurations,
  extractIsoDates,
  extractMetrics,
  extractPercents,
  extractRatings,
  extractRelativeTimes,
  extractTimes,
  extractTypedValues,
  parseFormattedNumber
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

  it("extracts full uncomma'd and comma-grouped multi-digit currency and count amounts without truncation", () => {
    expect(extractCurrencies("$1500")).toEqual([
      { amount: 1500, currency: "USD", raw: "$1500" }
    ]);
    expect(extractCurrencies("€2499.99")).toEqual([
      { amount: 2499.99, currency: "EUR", raw: "€2499.99" }
    ]);
    expect(extractCurrencies("$1,500")).toEqual([
      { amount: 1500, currency: "USD", raw: "$1,500" }
    ]);
    expect(extractCurrencies("$99.95")).toEqual([
      { amount: 99.95, currency: "USD", raw: "$99.95" }
    ]);
    expect(extractCurrencies("£10000")).toEqual([
      { amount: 10000, currency: "GBP", raw: "£10000" }
    ]);
    expect(extractCurrencies("£1200.50 | USD 1500 | 2499.99 EUR | $1,234,567.89")).toEqual([
      { amount: 1200.5, currency: "GBP", raw: "£1200.50" },
      { amount: 1500, currency: "USD", raw: "USD 1500" },
      { amount: 2499.99, currency: "EUR", raw: "2499.99 EUR" },
      { amount: 1234567.89, currency: "USD", raw: "$1,234,567.89" }
    ]);
    expect(extractTypedValues("Price $1500 or €2499.99").currencies).toEqual([
      { amount: 1500, currency: "USD", raw: "$1500" },
      { amount: 2499.99, currency: "EUR", raw: "€2499.99" }
    ]);
    expect(extractCounts("Qty: 1500 | Count 2499 | 12000 items")).toEqual([
      { value: 1500, unit: "qty", raw: "Qty: 1500" },
      { value: 2499, unit: "count", raw: "Count 2499" },
      { value: 12000, unit: "item", raw: "12000 items" }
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

  it("extracts natural English and slash dates with strict calendar bounds and deterministic year handling", () => {
    expect(extractDates("Due March 15, 2026; alt 15 Mar 2026; US 03/15/2026; ISO 2026-03-16")).toEqual([
      { isoDate: "2026-03-15", year: 2026, month: 3, day: 15, raw: "March 15, 2026" },
      { isoDate: "2026-03-15", year: 2026, month: 3, day: 15, raw: "15 Mar 2026" },
      { isoDate: "2026-03-15", year: 2026, month: 3, day: 15, raw: "03/15/2026" },
      { isoDate: "2026-03-16", year: 2026, month: 3, day: 16, raw: "2026-03-16" }
    ]);

    expect(extractDates("Mar 15 and April 5th and 15th of March, 2026")).toEqual([
      { isoDate: "--03-15", year: 0, month: 3, day: 15, raw: "Mar 15" },
      { isoDate: "--04-05", year: 0, month: 4, day: 5, raw: "April 5th" },
      { isoDate: "2026-03-15", year: 2026, month: 3, day: 15, raw: "15th of March, 2026" }
    ]);

    expect(extractDates("Mar 15", { referenceYear: 2026 })).toEqual([
      { isoDate: "2026-03-15", year: 2026, month: 3, day: 15, raw: "Mar 15" }
    ]);

    // Strict bounds reject invalid calendar dates, out-of-range months, and non-dates.
    expect(
      extractDates("Feb 29, 2026 | Feb 30, 2026 | 13/45/2026 | 15/03/2026 | May 2026 | 4.5/5")
    ).toEqual([]);
    expect(extractDates("Feb 29, 2024")).toEqual([
      { isoDate: "2024-02-29", year: 2024, month: 2, day: 29, raw: "Feb 29, 2024" }
    ]);
  });

  it("extracts 12-hour and 24-hour times with strict bounds while ignoring ISO date-times", () => {
    expect(extractTimes("Meet 10:30 AM, follow-up 2:45pm, cutoff 14:30, alarm 5pm")).toEqual([
      { isoTime: "10:30", hour: 10, minute: 30, raw: "10:30 AM" },
      { isoTime: "14:45", hour: 14, minute: 45, raw: "2:45pm" },
      { isoTime: "14:30", hour: 14, minute: 30, raw: "14:30" },
      { isoTime: "17:00", hour: 17, minute: 0, raw: "5pm" }
    ]);
    expect(extractTimes("Midnight 12:00 AM, noon 12:30 PM, exact 2:45:10 p.m.")).toEqual([
      { isoTime: "00:00", hour: 0, minute: 0, raw: "12:00 AM" },
      { isoTime: "12:30", hour: 12, minute: 30, raw: "12:30 PM" },
      { isoTime: "14:45:10", hour: 14, minute: 45, second: 10, raw: "2:45:10 p.m." }
    ]);
    expect(extractTimes("25:00 | 14:60 | 0:30 AM | 13:30 PM | 2026-12-24T09:30:15-07:00")).toEqual([]);
  });

  it("caches date and time regexes with zero runtime RegExp compilation", () => {
    const RealRegExp = globalThis.RegExp;
    let compiledCount = 0;
    globalThis.RegExp = new Proxy(RealRegExp, {
      construct(target, args, newTarget) {
        compiledCount += 1;
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg, args) {
        compiledCount += 1;
        return Reflect.apply(target, thisArg, args);
      }
    });
    try {
      expect(extractDates("March 15, 2026 and Mar 15 and 15 Mar 2026 and 03/15/2026")).toHaveLength(4);
      expect(extractTimes("10:30 AM, 2:45pm, 14:30")).toHaveLength(3);
      expect(extractTypedValues("March 15, 2026 at 2:45pm").times).toHaveLength(1);
      expect(compiledCount).toBe(0);
    } finally {
      globalThis.RegExp = RealRegExp;
    }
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

  it("extracts abbreviated magnitude numbers and comma-separated integers without floating-point drift", () => {
    expect(parseFormattedNumber("1,234")).toBe(1234);
    expect(parseFormattedNumber("12.4", "k")).toBe(12400);
    expect(parseFormattedNumber("1.15", "k")).toBe(1150);
    expect(parseFormattedNumber("1.2", "M")).toBe(1200000);
    expect(parseFormattedNumber("3.5", "B")).toBe(3500000000);
    expect(extractAbbreviatedNumbers("12.4k | 1.2M | 3.5B | 2.1T")).toEqual([
      { value: 12400, suffix: "k", raw: "12.4k" },
      { value: 1200000, suffix: "m", raw: "1.2M" },
      { value: 3500000000, suffix: "b", raw: "3.5B" },
      { value: 2100000000000, suffix: "t", raw: "2.1T" }
    ]);
    expect(extractAbbreviatedNumbers("3d 4h 22m | 15m ago | 1.2kg | 5km | 250ms")).toEqual([]);
    expect(extractCurrencies("$1.2k and EUR 2.5M")).toEqual([
      { amount: 1200, currency: "USD", raw: "$1.2k" },
      { amount: 2500000, currency: "EUR", raw: "EUR 2.5M" }
    ]);
  });

  it("extracts general suffix and prefix labeled metrics while excluding stop words", () => {
    expect(extractMetrics("234 comments | 56 points | 245 views | 18 answers | 42 upvotes")).toEqual([
      { value: 234, unit: "comment", form: "suffix", raw: "234 comments" },
      { value: 56, unit: "point", form: "suffix", raw: "56 points" },
      { value: 245, unit: "view", form: "suffix", raw: "245 views" },
      { value: 18, unit: "answer", form: "suffix", raw: "18 answers" },
      { value: 42, unit: "upvote", form: "suffix", raw: "42 upvotes" }
    ]);
    expect(extractMetrics("lvl 75, level 99, rank 4 score: 88")).toEqual([
      { value: 75, unit: "lvl", form: "prefix", raw: "lvl 75" },
      { value: 99, unit: "level", form: "prefix", raw: "level 99" },
      { value: 4, unit: "rank", form: "prefix", raw: "rank 4" },
      { value: 88, unit: "score", form: "prefix", raw: "score: 88" }
    ]);
    expect(extractMetrics("12.4k downloads and 1,234 stars")).toEqual([
      { value: 12400, unit: "download", form: "suffix", raw: "12.4k downloads" },
      { value: 1234, unit: "star", form: "suffix", raw: "1,234 stars" }
    ]);
    expect(extractMetrics("in 2026 at 5 for 10 the 3 and 4")).toEqual([]);
  });

  it("treats star counts above 5 as counts/metrics instead of dropping them in the 0..5 rating check", () => {
    expect(extractRatings("1,234 stars")).toEqual([]);
    expect(extractCounts("1,234 stars")).toEqual([
      { value: 1234, unit: "star", raw: "1,234 stars" }
    ]);
    expect(extractCounts("12.4k stars")).toEqual([
      { value: 12400, unit: "star", raw: "12.4k stars" }
    ]);
    expect(extractCounts("1,234 \u2605")).toEqual([
      { value: 1234, unit: "star", raw: "1,234 \u2605" }
    ]);
    expect(extractCounts("4.5 stars")).toEqual([]);
    expect(extractRatings("4.5 stars")).toEqual([
      { value: 4.5, scale: 5, raw: "4.5 stars" }
    ]);
    const highStars = extractTypedValues("1,234 stars");
    expect(highStars.ratings).toEqual([]);
    expect(highStars.metrics).toEqual([
      { value: 1234, unit: "star", form: "suffix", raw: "1,234 stars" }
    ]);
    expect(highStars.typedValues).toContainEqual({
      kind: "metric",
      value: 1234,
      unit: "star",
      form: "suffix",
      raw: "1,234 stars"
    });
    const lowStars = extractTypedValues("4.5 stars");
    expect(lowStars.ratings).toEqual([{ value: 4.5, scale: 5, raw: "4.5 stars" }]);
    expect(lowStars.metrics).toEqual([]);
  });

  it("extracts durations as canonical seconds without colliding with relative times or ISO timestamps", () => {
    expect(extractDurations("127 hours 18 minutes")).toEqual([
      { seconds: 458280, raw: "127 hours 18 minutes" }
    ]);
    expect(extractDurations("3d 4h 22m")).toEqual([
      { seconds: 274920, raw: "3d 4h 22m" }
    ]);
    expect(extractDurations("04:22")).toEqual([
      { seconds: 262, raw: "04:22" }
    ]);
    expect(extractDurations("1:04:22")).toEqual([
      { seconds: 3862, raw: "1:04:22" }
    ]);
    expect(extractDurations("2h30m and 1 hour, 2 minutes and 3 seconds")).toEqual([
      { seconds: 9000, raw: "2h30m" },
      { seconds: 3723, raw: "1 hour, 2 minutes and 3 seconds" }
    ]);
    expect(extractDurations("3 hours ago | 2d ago | 10:30 AM | 2024-03-15T14:30:00Z | 1.2M | 5m views")).toEqual([]);
  });

  it("extracts relative times as canonical delta seconds", () => {
    expect(extractRelativeTimes("3 hours ago | 2d ago | 15 minutes ago | just now")).toEqual([
      { deltaSeconds: -10800, raw: "3 hours ago" },
      { deltaSeconds: -172800, raw: "2d ago" },
      { deltaSeconds: -900, raw: "15 minutes ago" },
      { deltaSeconds: 0, raw: "just now" }
    ]);
    expect(extractRelativeTimes("an hour ago | yesterday | tomorrow | in 5 minutes")).toEqual([
      { deltaSeconds: -3600, raw: "an hour ago" },
      { deltaSeconds: -86400, raw: "yesterday" },
      { deltaSeconds: 86400, raw: "tomorrow" },
      { deltaSeconds: 300, raw: "in 5 minutes" }
    ]);
  });

  it("handles all 20+ audited real-world value samples deterministically via extractTypedValues", () => {
    const samples: readonly {
      readonly input: string;
      readonly expected: Record<string, unknown>;
    }[] = [
      { input: "$18.50", expected: { kind: "currency", amount: 18.5, currency: "USD" } },
      { input: "$1.2k", expected: { kind: "currency", amount: 1200, currency: "USD" } },
      { input: "4.5/5", expected: { kind: "rating", value: 4.5, scale: 5 } },
      { input: "4.5 stars", expected: { kind: "rating", value: 4.5, scale: 5 } },
      { input: "98.2%", expected: { kind: "percent", value: 98.2 } },
      { input: "2024-03-15", expected: { kind: "date", isoDate: "2024-03-15" } },
      { input: "March 15, 2026", expected: { kind: "date", isoDate: "2026-03-15" } },
      { input: "15 Mar 2026", expected: { kind: "date", isoDate: "2026-03-15" } },
      { input: "July 16, 1969", expected: { kind: "date", isoDate: "1969-07-16" } },
      { input: "2024-03-15T14:30:00Z", expected: { kind: "datetime", isoDateTime: "2024-03-15T14:30:00Z" } },
      { input: "12.4k", expected: { kind: "abbreviated_number", value: 12400, suffix: "k" } },
      { input: "1.2M", expected: { kind: "abbreviated_number", value: 1200000, suffix: "m" } },
      { input: "3.5B", expected: { kind: "abbreviated_number", value: 3500000000, suffix: "b" } },
      { input: "234 comments", expected: { kind: "metric", value: 234, unit: "comment" } },
      { input: "56 points", expected: { kind: "metric", value: 56, unit: "point" } },
      { input: "1,234 stars", expected: { kind: "metric", value: 1234, unit: "star" } },
      { input: "245 views", expected: { kind: "metric", value: 245, unit: "view" } },
      { input: "18 answers", expected: { kind: "metric", value: 18, unit: "answer" } },
      { input: "42 upvotes", expected: { kind: "metric", value: 42, unit: "upvote" } },
      { input: "lvl 75", expected: { kind: "metric", value: 75, unit: "lvl" } },
      { input: "level 99", expected: { kind: "metric", value: 99, unit: "level" } },
      { input: "rank 4", expected: { kind: "metric", value: 4, unit: "rank" } },
      { input: "score: 88", expected: { kind: "metric", value: 88, unit: "score" } },
      { input: "127 hours 18 minutes", expected: { kind: "duration", seconds: 458280 } },
      { input: "3d 4h 22m", expected: { kind: "duration", seconds: 274920 } },
      { input: "04:22", expected: { kind: "duration", seconds: 262 } },
      { input: "3 hours ago", expected: { kind: "relative_time", deltaSeconds: -10800 } },
      { input: "2d ago", expected: { kind: "relative_time", deltaSeconds: -172800 } },
      { input: "15 minutes ago", expected: { kind: "relative_time", deltaSeconds: -900 } },
      { input: "just now", expected: { kind: "relative_time", deltaSeconds: 0 } }
    ];

    for (const sample of samples) {
      const result = extractTypedValues(sample.input);
      expect(result.typedValues).toContainEqual(expect.objectContaining(sample.expected));
    }

    // Ensure durations and relative times never leak into metrics or abbreviated numbers.
    const mission = extractTypedValues("127 hours 18 minutes | 3d 4h 22m | 3 hours ago | 2d ago");
    expect(mission.metrics).toEqual([]);
    expect(mission.abbreviatedNumbers).toEqual([]);
    expect(mission.durations.map((d) => d.seconds)).toEqual([458280, 274920]);
    expect(mission.relativeTimes.map((r) => r.deltaSeconds)).toEqual([-10800, -172800]);
  });
});
