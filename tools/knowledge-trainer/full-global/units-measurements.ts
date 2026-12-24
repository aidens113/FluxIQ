import {
  conceptLexiconEntrySchema,
  knowledgeFactSchema
} from "../../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  KnowledgeFact,
  KnowledgeLayer
} from "../../../packages/contracts/src/connections.ts";
import {
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon
} from "../dataset-assembly/index.ts";

export const UNITS_SOURCE = "fluxiq-units-standard" as const;
export const UNITS_LICENSE = "Apache-2.0" as const;

type UnitSpec = readonly [
  concept: string,
  dimension: string,
  forms: readonly string[],
  synonyms?: readonly string[]
];

type CurrencySpec = readonly [
  code: string,
  symbol: string,
  forms: readonly string[],
  synonyms?: readonly string[]
];

type ConversionSpec = readonly [from: string, to: string, factor: number];

const MEASUREMENT_DIMENSIONS: readonly string[] = [
  "currency", "mass", "volume", "length", "time",
  "digital_storage", "temperature", "rating", "percentage", "quantity"
];

const CURRENCY_SPECS: readonly CurrencySpec[] = [
  ["USD", "$", ["usd", "us dollar", "$"], ["dollar", "dollars", "us$"]],
  ["EUR", "€", ["eur", "euro", "€"], ["euros"]],
  ["GBP", "£", ["gbp", "pound sterling", "£"], ["british pound", "pounds sterling"]],
  ["JPY", "¥", ["jpy", "japanese yen", "¥"], ["yen"]],
  ["CAD", "C$", ["cad", "canadian dollar", "c$"], ["ca$"]],
  ["AUD", "A$", ["aud", "australian dollar", "a$"], ["au$"]],
  ["CHF", "CHF", ["chf", "swiss franc"], ["franc", "francs"]],
  ["CNY", "CN¥", ["cny", "chinese yuan", "rmb"], ["renminbi", "yuan"]],
  ["INR", "₹", ["inr", "indian rupee", "₹"], ["rupee", "rupees", "rs"]],
  ["MXN", "Mex$", ["mxn", "mexican peso", "mex$"], ["peso", "pesos"]],
  ["BRL", "R$", ["brl", "brazilian real", "r$"], ["reais"]],
  ["KRW", "₩", ["krw", "south korean won", "₩"], ["won"]],
  ["SEK", "kr", ["sek", "swedish krona"], ["krona", "kronor"]],
  ["NOK", "kr", ["nok", "norwegian krone"], ["krone", "kroner"]],
  ["DKK", "kr", ["dkk", "danish krone"]],
  ["PLN", "zł", ["pln", "polish zloty", "zł"], ["zloty"]],
  ["SGD", "S$", ["sgd", "singapore dollar", "s$"]],
  ["HKD", "HK$", ["hkd", "hong kong dollar", "hk$"]],
  ["NZD", "NZ$", ["nzd", "new zealand dollar", "nz$"]],
  ["ZAR", "R", ["zar", "south african rand"], ["rand"]],
  ["AED", "AED", ["aed", "uae dirham"], ["dirham"]],
  ["SAR", "SAR", ["sar", "saudi riyal"], ["riyal"]],
  ["TRY", "₺", ["try", "turkish lira", "₺"], ["lira"]],
  ["ILS", "₪", ["ils", "israeli shekel", "₪"], ["shekel", "nis"]],
  ["PHP", "₱", ["php", "philippine peso", "₱"]],
  ["THB", "฿", ["thb", "thai baht", "฿"], ["baht"]],
  ["MYR", "RM", ["myr", "malaysian ringgit", "rm"], ["ringgit"]],
  ["IDR", "Rp", ["idr", "indonesian rupiah", "rp"], ["rupiah"]],
  ["VND", "₫", ["vnd", "vietnamese dong", "₫"], ["dong"]],
  ["TWD", "NT$", ["twd", "new taiwan dollar", "nt$"]]
];

const UNIT_SPECS: readonly UnitSpec[] = [
  // Currency subunits
  ["usd_cent", "currency", ["cent", "cents", "¢"], ["penny", "pennies"]],
  ["eur_cent", "currency", ["euro cent", "euro cents"]],
  ["gbp_pence", "currency", ["pence", "penny sterling"]],

  // Mass / Weight
  ["mg", "mass", ["mg", "milligram", "milligrams"]],
  ["g", "mass", ["g", "gram", "grams"], ["gm", "gms"]],
  ["kg", "mass", ["kg", "kilogram", "kilograms"], ["kilo", "kilos", "kgs"]],
  ["metric_ton", "mass", ["metric ton", "tonne", "tonnes"], ["mt"]],
  ["oz", "mass", ["oz", "ounce", "ounces"]],
  ["lb", "mass", ["lb", "lbs", "pound", "pounds"]],
  ["stone", "mass", ["stone", "stones", "st"]],
  ["short_ton", "mass", ["short ton", "us ton", "tons"]],

  // Volume
  ["ml", "volume", ["ml", "milliliter", "milliliters"], ["millilitre", "millilitres"]],
  ["cl", "volume", ["cl", "centiliter", "centiliters"], ["centilitre"]],
  ["dl", "volume", ["dl", "deciliter", "deciliters"], ["decilitre"]],
  ["l", "volume", ["l", "liter", "liters"], ["litre", "litres"]],
  ["cubic_meter", "volume", ["cubic meter", "cubic meters", "m3"], ["cubic metre"]],
  ["tsp", "volume", ["tsp", "teaspoon", "teaspoons"]],
  ["tbsp", "volume", ["tbsp", "tablespoon", "tablespoons"]],
  ["fl_oz", "volume", ["fl oz", "fluid ounce", "fluid ounces"], ["fl. oz."]],
  ["cup", "volume", ["cup", "cups"]],
  ["pint", "volume", ["pint", "pints", "pt"]],
  ["quart", "volume", ["quart", "quarts", "qt"]],
  ["gallon", "volume", ["gallon", "gallons", "gal"]],

  // Length / Distance
  ["mm", "length", ["mm", "millimeter", "millimeters"], ["millimetre", "millimetres"]],
  ["cm", "length", ["cm", "centimeter", "centimeters"], ["centimetre", "centimetres"]],
  ["dm", "length", ["dm", "decimeter", "decimeters"]],
  ["m", "length", ["m", "meter", "meters"], ["metre", "metres"]],
  ["km", "length", ["km", "kilometer", "kilometers"], ["kilometre", "kilometres"]],
  ["inch", "length", ["in", "inch", "inches"], ["\""]],
  ["foot", "length", ["ft", "foot", "feet"], ["'"]],
  ["yard", "length", ["yd", "yard", "yards"]],
  ["mile", "length", ["mi", "mile", "miles"]],
  ["nautical_mile", "length", ["nmi", "nautical mile", "nautical miles"]],

  // Time / Duration
  ["ms", "time", ["ms", "millisecond", "milliseconds"]],
  ["second", "time", ["sec", "second", "seconds"], ["secs", "s"]],
  ["minute", "time", ["min", "minute", "minutes"], ["mins"]],
  ["hour", "time", ["hr", "hour", "hours"], ["hrs", "h"]],
  ["day", "time", ["day", "days", "d"]],
  ["week", "time", ["wk", "week", "weeks"], ["wks"]],
  ["month", "time", ["mo", "month", "months"], ["mos"]],
  ["year", "time", ["yr", "year", "years"], ["yrs"]],

  // Digital Storage
  ["bit", "digital_storage", ["bit", "bits", "b"]],
  ["byte", "digital_storage", ["byte", "bytes", "B"]],
  ["kb", "digital_storage", ["kb", "kilobyte", "kilobytes"]],
  ["mb", "digital_storage", ["mb", "megabyte", "megabytes"]],
  ["gb", "digital_storage", ["gb", "gigabyte", "gigabytes"]],
  ["tb", "digital_storage", ["tb", "terabyte", "terabytes"]],
  ["pb", "digital_storage", ["pb", "petabyte", "petabytes"]],
  ["kib", "digital_storage", ["kib", "kibibyte", "kibibytes"]],
  ["mib", "digital_storage", ["mib", "mebibyte", "mebibytes"]],
  ["gib", "digital_storage", ["gib", "gibibyte", "gibibytes"]],
  ["tib", "digital_storage", ["tib", "tebibyte", "tebibytes"]],

  // Temperature
  ["celsius", "temperature", ["celsius", "°c", "deg c"], ["centigrade"]],
  ["fahrenheit", "temperature", ["fahrenheit", "°f", "deg f"]],
  ["kelvin", "temperature", ["kelvin", "k"]],

  // Rating
  ["five_star_scale", "rating", ["5 stars", "out of 5", "star rating"], ["stars"]],
  ["ten_point_scale", "rating", ["out of 10", "10 point scale"], ["ten point"]],
  ["hundred_point_scale", "rating", ["out of 100", "100 point scale"], ["score out of 100"]],
  ["thumbs_rating", "rating", ["thumbs up", "thumbs rating"], ["likes"]],
  ["net_promoter_score", "rating", ["nps", "net promoter score"]],

  // Percentage
  ["percent", "percentage", ["%", "percent", "percentage"], ["pct"]],
  ["basis_point", "percentage", ["bps", "basis point", "basis points"]],
  ["permille", "percentage", ["‰", "permille", "per mille"]],
  ["ratio_unit", "percentage", ["ratio", "proportion", "fraction"]],

  // Quantity / Count
  ["piece", "quantity", ["piece", "pieces", "pc", "pcs"], ["each", "ea", "unit", "units"]],
  ["pair", "quantity", ["pair", "pairs", "pr"]],
  ["dozen", "quantity", ["dozen", "dozens", "doz", "dz"]],
  ["gross", "quantity", ["gross"]],
  ["pack", "quantity", ["pack", "packs", "pk"], ["package", "packages"]],
  ["box", "quantity", ["box", "boxes", "bx"]],
  ["case_pack", "quantity", ["case", "cases", "cs"]],
  ["bundle", "quantity", ["bundle", "bundles"]],
  ["set", "quantity", ["set", "sets"]],
  ["serving", "quantity", ["serving", "servings"]],
  ["sheet", "quantity", ["sheet", "sheets"]],
  ["roll", "quantity", ["roll", "rolls"]]
];

const EXACT_CONVERSIONS: readonly ConversionSpec[] = [
  // Currency subunits
  ["USD", "usd_cent", 100],
  ["EUR", "eur_cent", 100],
  ["GBP", "gbp_pence", 100],

  // Mass
  ["g", "mg", 1000],
  ["kg", "g", 1000],
  ["metric_ton", "kg", 1000],
  ["lb", "oz", 16],
  ["stone", "lb", 14],
  ["short_ton", "lb", 2000],
  ["lb", "g", 453.59237],
  ["oz", "g", 28.349523125],
  ["kg", "lb", 2.20462262185],

  // Volume
  ["l", "ml", 1000],
  ["l", "cl", 100],
  ["l", "dl", 10],
  ["cubic_meter", "l", 1000],
  ["tbsp", "tsp", 3],
  ["fl_oz", "tbsp", 2],
  ["cup", "fl_oz", 8],
  ["pint", "cup", 2],
  ["quart", "pint", 2],
  ["gallon", "quart", 4],
  ["gallon", "fl_oz", 128],
  ["gallon", "l", 3.785411784],
  ["fl_oz", "ml", 29.5735295625],
  ["cup", "ml", 236.5882365],

  // Length
  ["cm", "mm", 10],
  ["m", "cm", 100],
  ["m", "mm", 1000],
  ["m", "dm", 10],
  ["km", "m", 1000],
  ["foot", "inch", 12],
  ["yard", "foot", 3],
  ["mile", "foot", 5280],
  ["mile", "yard", 1760],
  ["inch", "cm", 2.54],
  ["foot", "m", 0.3048],
  ["yard", "m", 0.9144],
  ["mile", "km", 1.609344],
  ["nautical_mile", "m", 1852],

  // Time
  ["second", "ms", 1000],
  ["minute", "second", 60],
  ["hour", "minute", 60],
  ["hour", "second", 3600],
  ["day", "hour", 24],
  ["week", "day", 7],
  ["month", "day", 30],
  ["year", "month", 12],
  ["year", "day", 365],

  // Digital Storage
  ["byte", "bit", 8],
  ["kb", "byte", 1000],
  ["mb", "kb", 1000],
  ["gb", "mb", 1000],
  ["tb", "gb", 1000],
  ["pb", "tb", 1000],
  ["kib", "byte", 1024],
  ["mib", "kib", 1024],
  ["gib", "mib", 1024],
  ["tib", "gib", 1024],

  // Temperature scale deltas
  ["celsius", "fahrenheit", 1.8],
  ["celsius", "kelvin", 1],

  // Rating scale normalization
  ["five_star_scale", "ten_point_scale", 2],
  ["five_star_scale", "hundred_point_scale", 20],
  ["ten_point_scale", "hundred_point_scale", 10],

  // Percentage
  ["ratio_unit", "percent", 100],
  ["ratio_unit", "permille", 1000],
  ["ratio_unit", "basis_point", 10000],
  ["percent", "permille", 10],
  ["percent", "basis_point", 100],

  // Quantity
  ["pair", "piece", 2],
  ["dozen", "piece", 12],
  ["gross", "dozen", 12],
  ["gross", "piece", 144]
];

export type UnitsExtractionOptions = {
  readonly layer?: KnowledgeLayer;
  readonly includeInverseConversions?: boolean;
};

export type UnitsExtractionStats = {
  readonly dimensionCount: number;
  readonly unitCount: number;
  readonly currencyCount: number;
  readonly conversionFacts: number;
  readonly currencySymbolFacts: number;
  readonly totalFacts: number;
  readonly lexiconEntries: number;
};

export type UnitsExtractionResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: UnitsExtractionStats;
};

function roundFactor(value: number): number {
  return Number(value.toPrecision(12));
}

/**
 * Deterministically builds comprehensive domain-neutral measurement taxonomy,
 * `unit_of`, `currency_symbol`, exact `unit_conversion(from, to, factor)` facts,
 * and unit/currency lexicon entries across 10 universal dimensions.
 */
export function buildUnitsAndMeasurements(
  options: UnitsExtractionOptions = {}
): UnitsExtractionResult {
  const layer = options.layer ?? "l1_global";
  const includeInverse = options.includeInverseConversions !== false;

  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactIds = new Set<string>();

  const pushFact = (
    id: string,
    predicate: string,
    values: readonly (string | number)[]
  ): void => {
    if (seenFactIds.has(id)) return;
    seenFactIds.add(id);
    rawFacts.push(
      knowledgeFactSchema.parse({
        id,
        predicate,
        args: values.map((value) => ({ kind: "literal", value })),
        layer,
        evidenceGrade: "promoted",
        source: UNITS_SOURCE,
        license: UNITS_LICENSE
      })
    );
  };

  for (const dimension of MEASUREMENT_DIMENSIONS) {
    pushFact(`l1.units.is_a.${dimension}.measurement_dimension`, "is_a", [dimension, "measurement_dimension"]);
  }

  const pushLexicon = (
    id: string,
    concept: string,
    forms: readonly string[],
    synonyms?: readonly string[]
  ): void => {
    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id,
        concept,
        surfaceForms: [...forms],
        polarity: "neutral",
        partOfSpeech: "symbol",
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: 0.95,
        ...(synonyms !== undefined && synonyms.length > 0 ? { synonyms: [...synonyms] } : {}),
        source: UNITS_SOURCE,
        license: UNITS_LICENSE
      })
    );
  };

  let currencySymbolFacts = 0;
  for (const [code, symbol, forms, synonyms] of CURRENCY_SPECS) {
    const lowerCode = code.toLowerCase();
    pushFact(`l1.units.is_a.${lowerCode}.currency`, "is_a", [code, "currency"]);
    pushFact(`l1.units.unit_of.${lowerCode}.currency`, "unit_of", [code, "currency"]);
    pushFact(`l1.units.currency_symbol.${lowerCode}`, "currency_symbol", [code, symbol]);
    currencySymbolFacts += 1;
    pushLexicon(`l1.units.lex.currency.${lowerCode}`, code, forms, synonyms);
  }

  for (const [concept, dimension, forms, synonyms] of UNIT_SPECS) {
    pushFact(`l1.units.is_a.${concept}.${dimension}`, "is_a", [concept, dimension]);
    pushFact(`l1.units.unit_of.${concept}.${dimension}`, "unit_of", [concept, dimension]);
    pushLexicon(`l1.units.lex.unit.${concept}`, concept, forms, synonyms);
  }

  let conversionFacts = 0;
  for (const [from, to, factor] of EXACT_CONVERSIONS) {
    pushFact(`l1.units.conv.${from.toLowerCase()}.to.${to.toLowerCase()}`, "unit_conversion", [from, to, factor]);
    conversionFacts += 1;
    if (includeInverse && factor !== 0) {
      pushFact(`l1.units.conv.${to.toLowerCase()}.to.${from.toLowerCase()}`, "unit_conversion", [
        to,
        from,
        roundFactor(1 / factor)
      ]);
      conversionFacts += 1;
    }
  }

  const cleanFacts = filterDomainNeutralFacts(rawFacts);
  const cleanLexicon = filterDomainNeutralLexicon(rawLexicon);

  return {
    facts: cleanFacts.kept,
    lexicon: cleanLexicon.kept,
    stats: {
      dimensionCount: MEASUREMENT_DIMENSIONS.length,
      unitCount: UNIT_SPECS.length + CURRENCY_SPECS.length,
      currencyCount: CURRENCY_SPECS.length,
      conversionFacts,
      currencySymbolFacts,
      totalFacts: cleanFacts.kept.length,
      lexiconEntries: cleanLexicon.kept.length
    }
  };
}
