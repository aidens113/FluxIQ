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
type AffineTemperatureSpec = readonly [from: string, to: string, scale: number, offset: number];

const MEASUREMENT_DIMENSIONS: readonly string[] = [
  "currency", "mass", "volume", "length", "time",
  "digital_storage", "temperature", "rating", "percentage", "quantity",
  "area", "speed", "force", "energy", "power", "pressure", "frequency",
  "angle", "data_rate"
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
  ["ug", "mass", ["ug", "mcg", "microgram", "micrograms"]],
  ["mg", "mass", ["mg", "milligram", "milligrams"]],
  ["g", "mass", ["gram", "grams", "gm", "gms"]],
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
  ["l", "volume", ["liter", "liters", "litre", "litres"]],
  ["cubic_cm", "volume", ["cm3", "cc", "cubic centimeter", "cubic centimeters"]],
  ["cubic_meter", "volume", ["cubic meter", "cubic meters", "m3"], ["cubic metre"]],
  ["tsp", "volume", ["tsp", "teaspoon", "teaspoons"]],
  ["tbsp", "volume", ["tbsp", "tablespoon", "tablespoons"]],
  ["fl_oz", "volume", ["fl oz", "fluid ounce", "fluid ounces"], ["fl. oz."]],
  ["cup", "volume", ["cup", "cups"]],
  ["pint", "volume", ["pint", "pints", "pt"]],
  ["quart", "volume", ["quart", "quarts", "qt"]],
  ["gallon", "volume", ["gallon", "gallons", "gal"]],

  // Length / Distance
  ["nm", "length", ["nm", "nanometer", "nanometers"], ["nanometre"]],
  ["um", "length", ["um", "micrometer", "micrometers"], ["micron", "microns"]],
  ["mm", "length", ["mm", "millimeter", "millimeters"], ["millimetre", "millimetres"]],
  ["cm", "length", ["cm", "centimeter", "centimeters"], ["centimetre", "centimetres"]],
  ["dm", "length", ["dm", "decimeter", "decimeters"]],
  ["m", "length", ["meter", "meters", "metre", "metres"]],
  ["km", "length", ["km", "kilometer", "kilometers"], ["kilometre", "kilometres"]],
  ["inch", "length", ["in", "inch", "inches"]],
  ["foot", "length", ["ft", "foot", "feet"]],
  ["yard", "length", ["yd", "yard", "yards"]],
  ["mile", "length", ["mi", "mile", "miles"]],
  ["nautical_mile", "length", ["nmi", "nautical mile", "nautical miles"]],

  // Time / Duration
  ["ns", "time", ["ns", "nanosecond", "nanoseconds"]],
  ["us", "time", ["us", "microsecond", "microseconds"]],
  ["ms", "time", ["ms", "millisecond", "milliseconds"]],
  ["second", "time", ["sec", "second", "seconds"], ["secs"]],
  ["minute", "time", ["min", "minute", "minutes"], ["mins"]],
  ["hour", "time", ["hr", "hour", "hours"], ["hrs"]],
  ["day", "time", ["day", "days"]],
  ["week", "time", ["wk", "week", "weeks"], ["wks"]],
  ["month", "time", ["mo", "month", "months"], ["mos"]],
  ["year", "time", ["yr", "year", "years"], ["yrs"]],

  // Digital Storage / Data Size
  ["bit", "digital_storage", ["bit", "bits"]],
  ["byte", "digital_storage", ["byte", "bytes"]],
  ["kb", "digital_storage", ["kb", "kilobyte", "kilobytes"]],
  ["mb", "digital_storage", ["mb", "megabyte", "megabytes"]],
  ["gb", "digital_storage", ["gb", "gigabyte", "gigabytes"]],
  ["tb", "digital_storage", ["tb", "terabyte", "terabytes"]],
  ["pb", "digital_storage", ["pb", "petabyte", "petabytes"]],
  ["kib", "digital_storage", ["kib", "kibibyte", "kibibytes"]],
  ["mib", "digital_storage", ["mib", "mebibyte", "mebibytes"]],
  ["gib", "digital_storage", ["gib", "gibibyte", "gibibytes"]],
  ["tib", "digital_storage", ["tib", "tebibyte", "tebibytes"]],
  ["pib", "digital_storage", ["pib", "pebibyte", "pebibytes"]],

  // Temperature (affine scale; delta factors emitted separately via `temperature_delta_conversion`)
  ["celsius", "temperature", ["celsius", "°c", "deg c"], ["centigrade"]],
  ["fahrenheit", "temperature", ["fahrenheit", "°f", "deg f"]],
  ["kelvin", "temperature", ["kelvin", "kelvins"]],

  // Area
  ["mm2", "area", ["mm2", "square millimeter", "square millimeters"]],
  ["cm2", "area", ["cm2", "square centimeter", "square centimeters"]],
  ["m2", "area", ["m2", "square meter", "square meters"], ["sq m"]],
  ["hectare", "area", ["ha", "hectare", "hectares"]],
  ["km2", "area", ["km2", "square kilometer", "square kilometers"]],
  ["sq_in", "area", ["sq in", "square inch", "square inches"]],
  ["sq_ft", "area", ["sq ft", "square foot", "square feet"]],
  ["sq_yd", "area", ["sq yd", "square yard", "square yards"]],
  ["acre", "area", ["acre", "acres"]],
  ["sq_mi", "area", ["sq mi", "square mile", "square miles"]],

  // Speed
  ["m_per_s", "speed", ["m/s", "meters per second", "metres per second"]],
  ["km_per_h", "speed", ["km/h", "kph", "kilometers per hour"]],
  ["mph", "speed", ["mph", "miles per hour"]],
  ["ft_per_s", "speed", ["ft/s", "feet per second"]],
  ["knot", "speed", ["knot", "knots", "kn"]],

  // Force
  ["mN", "force", ["mN", "millinewton", "millinewtons"]],
  ["newton", "force", ["newton", "newtons"]],
  ["kN", "force", ["kN", "kilonewton", "kilonewtons"]],
  ["lbf", "force", ["lbf", "pound force", "pounds force"]],
  ["dyne", "force", ["dyne", "dynes"]],

  // Energy
  ["joule", "energy", ["joule", "joules"]],
  ["kJ", "energy", ["kJ", "kilojoule", "kilojoules"]],
  ["MJ", "energy", ["MJ", "megajoule", "megajoules"]],
  ["cal", "energy", ["cal", "calorie", "calories"]],
  ["kcal", "energy", ["kcal", "kilocalorie", "kilocalories"]],
  ["wh", "energy", ["Wh", "watt hour", "watt hours"]],
  ["kwh", "energy", ["kWh", "kilowatt hour", "kilowatt hours"]],
  ["ev", "energy", ["eV", "electronvolt", "electronvolts"]],
  ["btu", "energy", ["btu", "british thermal unit"]],

  // Power
  ["mW", "power", ["mW", "milliwatt", "milliwatts"]],
  ["watt", "power", ["watt", "watts"]],
  ["kW", "power", ["kW", "kilowatt", "kilowatts"]],
  ["MW", "power", ["MW", "megawatt", "megawatts"]],
  ["hp", "power", ["hp", "horsepower"]],

  // Pressure
  ["pascal", "pressure", ["Pa", "pascal", "pascals"]],
  ["kPa", "pressure", ["kPa", "kilopascal", "kilopascals"]],
  ["MPa", "pressure", ["MPa", "megapascal", "megapascals"]],
  ["bar", "pressure", ["bar", "bars"]],
  ["mbar", "pressure", ["mbar", "millibar", "millibars"]],
  ["atm", "pressure", ["atm", "standard atmosphere"]],
  ["psi", "pressure", ["psi", "pounds per square inch"]],
  ["mmHg", "pressure", ["mmHg", "millimeters of mercury"]],
  ["torr", "pressure", ["torr"]],

  // Frequency
  ["hz", "frequency", ["Hz", "hertz"]],
  ["kHz", "frequency", ["kHz", "kilohertz"]],
  ["MHz", "frequency", ["MHz", "megahertz"]],
  ["GHz", "frequency", ["GHz", "gigahertz"]],
  ["rpm", "frequency", ["rpm", "revolutions per minute"]],

  // Angle
  ["radian", "angle", ["rad", "radian", "radians"]],
  ["degree", "angle", ["deg", "degree", "degrees"]],
  ["arcminute", "angle", ["arcmin", "arcminute", "arcminutes"]],
  ["arcsecond", "angle", ["arcsec", "arcsecond", "arcseconds"]],
  ["gradian", "angle", ["grad", "gradian", "gradians"]],
  ["turn", "angle", ["turn", "turns", "full revolution"]],

  // Data Rate
  ["bps", "data_rate", ["bps", "bits per second"]],
  ["kbps", "data_rate", ["kbps", "kilobits per second"]],
  ["mbps", "data_rate", ["mbps", "megabits per second"]],
  ["gbps", "data_rate", ["gbps", "gigabits per second"]],
  ["Bps", "data_rate", ["Bps", "bytes per second"]],
  ["kBps", "data_rate", ["kBps", "kilobytes per second"]],
  ["MBps", "data_rate", ["MBps", "megabytes per second"]],
  ["GBps", "data_rate", ["GBps", "gigabytes per second"]],
  ["KiBps", "data_rate", ["KiBps", "kibibytes per second"]],
  ["MiBps", "data_rate", ["MiBps", "mebibytes per second"]],
  ["GiBps", "data_rate", ["GiBps", "gibibytes per second"]],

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
  ["mg", "ug", 1000],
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
  ["cubic_cm", "ml", 1],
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
  ["um", "nm", 1000],
  ["mm", "um", 1000],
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
  ["us", "ns", 1000],
  ["ms", "us", 1000],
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
  ["pib", "tib", 1024],

  // Area
  ["cm2", "mm2", 100],
  ["m2", "cm2", 10000],
  ["hectare", "m2", 10000],
  ["km2", "hectare", 100],
  ["km2", "m2", 1000000],
  ["sq_ft", "sq_in", 144],
  ["sq_yd", "sq_ft", 9],
  ["acre", "sq_yd", 4840],
  ["sq_mi", "acre", 640],
  ["sq_ft", "m2", 0.09290304],

  // Speed
  ["m_per_s", "km_per_h", 3.6],
  ["mph", "m_per_s", 0.44704],
  ["ft_per_s", "m_per_s", 0.3048],
  ["knot", "km_per_h", 1.852],

  // Force
  ["newton", "mN", 1000],
  ["kN", "newton", 1000],
  ["lbf", "newton", 4.44822161526],
  ["newton", "dyne", 100000],

  // Energy
  ["kJ", "joule", 1000],
  ["MJ", "kJ", 1000],
  ["cal", "joule", 4.184],
  ["kcal", "cal", 1000],
  ["wh", "joule", 3600],
  ["kwh", "wh", 1000],
  ["kwh", "joule", 3600000],
  ["btu", "joule", 1055.05585262],
  ["ev", "joule", 1.602176634e-19],

  // Power
  ["watt", "mW", 1000],
  ["kW", "watt", 1000],
  ["MW", "kW", 1000],
  ["hp", "watt", 745.699871582],

  // Pressure
  ["kPa", "pascal", 1000],
  ["MPa", "kPa", 1000],
  ["bar", "pascal", 100000],
  ["bar", "mbar", 1000],
  ["atm", "pascal", 101325],
  ["psi", "pascal", 6894.75729317],
  ["mmHg", "pascal", 133.322387415],
  ["torr", "pascal", 133.322368421],

  // Frequency
  ["kHz", "hz", 1000],
  ["MHz", "kHz", 1000],
  ["GHz", "MHz", 1000],
  ["hz", "rpm", 60],

  // Angle
  ["degree", "arcminute", 60],
  ["arcminute", "arcsecond", 60],
  ["turn", "degree", 360],
  ["turn", "gradian", 400],
  ["degree", "radian", 0.0174532925199],

  // Data Rate
  ["kbps", "bps", 1000],
  ["mbps", "kbps", 1000],
  ["gbps", "mbps", 1000],
  ["Bps", "bps", 8],
  ["kBps", "Bps", 1000],
  ["MBps", "kBps", 1000],
  ["GBps", "MBps", 1000],
  ["KiBps", "Bps", 1024],
  ["MiBps", "KiBps", 1024],
  ["GiBps", "MiBps", 1024],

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

/**
 * Temperature scale factors apply ONLY to temperature differences (`temperature_delta`),
 * never to absolute temperatures. Absolute temperature conversion is affine via Kelvin.
 */
const TEMPERATURE_DELTA_CONVERSIONS: readonly ConversionSpec[] = [
  ["celsius", "fahrenheit", 1.8],
  ["celsius", "kelvin", 1],
  ["kelvin", "fahrenheit", 1.8]
];

/** Exact affine temperature mappings to Kelvin: `K = value * scale + offset`. */
const TEMPERATURE_AFFINE_TO_KELVIN: readonly AffineTemperatureSpec[] = [
  ["celsius", "kelvin", 1, 273.15],
  ["fahrenheit", "kelvin", roundFactor(5 / 9), roundFactor(273.15 - (32 * 5) / 9)],
  ["kelvin", "kelvin", 1, 0]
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
  readonly temperatureDeltaConversionFacts: number;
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
  pushFact("l1.units.is_a.temperature_delta.temperature", "is_a", ["temperature_delta", "temperature"]);
  pushFact("l1.units.equivalent_to.data_size.digital_storage", "equivalent_to", ["data_size", "digital_storage"]);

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

  let temperatureDeltaConversionFacts = 0;
  for (const [from, to, factor] of TEMPERATURE_DELTA_CONVERSIONS) {
    pushFact(
      `l1.units.temp_delta.${from.toLowerCase()}.to.${to.toLowerCase()}`,
      "temperature_delta_conversion",
      [from, to, factor]
    );
    temperatureDeltaConversionFacts += 1;
    if (includeInverse && factor !== 0) {
      pushFact(
        `l1.units.temp_delta.${to.toLowerCase()}.to.${from.toLowerCase()}`,
        "temperature_delta_conversion",
        [to, from, roundFactor(1 / factor)]
      );
      temperatureDeltaConversionFacts += 1;
    }
  }

  for (const [from, to, scale, offset] of TEMPERATURE_AFFINE_TO_KELVIN) {
    pushFact(
      `l1.units.temp_affine.${from.toLowerCase()}.to.${to.toLowerCase()}`,
      "temperature_scale_affine",
      [from, to, scale, offset]
    );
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
      temperatureDeltaConversionFacts,
      currencySymbolFacts,
      totalFacts: cleanFacts.kept.length,
      lexiconEntries: cleanLexicon.kept.length
    }
  };
}
