import type {
  DerivationStep,
  FactAtom,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { BuiltinAssertion } from "./text-match.ts";
import type { UnificationContext } from "./types.ts";

/** Relative/absolute floating-point equality tolerance for deterministic computation built-ins. */
export const FLOAT_EPSILON = 1e-9;

const ABSOLUTE_ZERO_TOLERANCE_K = -1e-9;
const KELVIN_OFFSET = 273.15;

/** Supported physical, informational, and domain-neutral unit dimensions (16 families). */
export type UnitDimension =
  | "length"
  | "mass"
  | "time"
  | "temperature"
  | "area"
  | "volume"
  | "speed"
  | "force"
  | "energy"
  | "power"
  | "pressure"
  | "frequency"
  | "angle"
  | "data_size"
  | "data_rate"
  | "percentage"
  | "quantity"
  | "currency_usd"
  | "currency_eur"
  | "currency_gbp";

type LinearUnitSpec = {
  readonly kind: "linear";
  readonly dimension: UnitDimension;
  readonly factorToBase: number;
};

type AffineTemperatureSpec = {
  readonly kind: "temperature";
  readonly dimension: "temperature";
  readonly toKelvin: (value: number) => number;
  readonly fromKelvin: (kelvin: number) => number;
};

type UnitSpec = LinearUnitSpec | AffineTemperatureSpec;

type CurrencySubunitInfo = {
  readonly code: string;
  readonly factorToMajor: number;
};

/** Normalizes a finite IEEE-754 number to 12 significant digits and eliminates `-0`. */
export function normalizeComputeNumber(value: number): number | undefined {
  if (!Number.isFinite(value)) return undefined;
  const rounded = Number(value.toPrecision(12));
  if (!Number.isFinite(rounded)) return undefined;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Deterministic scale-aware floating-point equality check (`1e-9` tolerance). */
export function computeNumbersEqual(actual: number, expected: number): boolean {
  if (actual === expected) return true;
  const scale = Math.max(1, Math.abs(actual), Math.abs(expected));
  return Math.abs(actual - expected) <= FLOAT_EPSILON * scale;
}

function registerLinear(
  table: Map<string, UnitSpec>,
  dimension: UnitDimension,
  entries: readonly (readonly [readonly string[], number])[]
): void {
  for (const [names, factorToBase] of entries) {
    const spec: LinearUnitSpec = { kind: "linear", dimension, factorToBase };
    for (const name of names) {
      table.set(name, spec);
    }
  }
}

function registerTemperature(table: Map<string, UnitSpec>): void {
  const kelvinSpec: AffineTemperatureSpec = {
    kind: "temperature",
    dimension: "temperature",
    toKelvin: (v) => v,
    fromKelvin: (k) => k
  };
  const celsiusSpec: AffineTemperatureSpec = {
    kind: "temperature",
    dimension: "temperature",
    toKelvin: (v) => v + KELVIN_OFFSET,
    fromKelvin: (k) => k - KELVIN_OFFSET
  };
  const fahrenheitSpec: AffineTemperatureSpec = {
    kind: "temperature",
    dimension: "temperature",
    toKelvin: (v) => ((v - 32) * 5) / 9 + KELVIN_OFFSET,
    fromKelvin: (k) => ((k - KELVIN_OFFSET) * 9) / 5 + 32
  };

  for (const name of ["kelvin", "K", "degK"]) table.set(name, kelvinSpec);
  for (const name of ["celsius", "C", "degC", "°C"]) table.set(name, celsiusSpec);
  for (const name of ["fahrenheit", "F", "degF", "°F"]) table.set(name, fahrenheitSpec);
}

function buildUnitTable(): ReadonlyMap<string, UnitSpec> {
  const table = new Map<string, UnitSpec>();

  // 1. length (base: m)
  const INCH_M = 0.0254;
  const FOOT_M = 0.3048;
  const YARD_M = 0.9144;
  const MILE_M = 1609.344;
  registerLinear(table, "length", [
    [["nm", "nanometer", "nanometre"], 1e-9],
    [["um", "µm", "micrometer", "micrometre"], 1e-6],
    [["mm", "millimeter", "millimetre"], 1e-3],
    [["cm", "centimeter", "centimetre"], 1e-2],
    [["dm", "decimeter", "decimetre"], 1e-1],
    [["m", "meter", "metre", "meters", "metres"], 1],
    [["km", "kilometer", "kilometre", "kilometers", "kilometres"], 1e3],
    [["inch", "in", "inches"], INCH_M],
    [["foot", "ft", "feet"], FOOT_M],
    [["yard", "yd", "yards"], YARD_M],
    [["mile", "mi", "miles"], MILE_M],
    [["nautical_mile", "nmi", "nautical_miles"], 1852]
  ]);

  // 2. mass (base: kg)
  const LB_KG = 0.45359237;
  registerLinear(table, "mass", [
    [["ug", "µg", "microgram"], 1e-9],
    [["mg", "milligram"], 1e-6],
    [["g", "gram", "grams"], 1e-3],
    [["kg", "kilogram", "kilograms"], 1],
    [["metric_ton", "tonne", "tonnes", "t"], 1000],
    [["oz", "ounce", "ounces"], LB_KG / 16],
    [["lb", "lbs", "pound", "pounds"], LB_KG],
    [["stone", "st"], LB_KG * 14],
    [["short_ton", "us_ton"], LB_KG * 2000]
  ]);

  // 3. time (base: second)
  registerLinear(table, "time", [
    [["ns", "nanosecond", "nanoseconds"], 1e-9],
    [["us", "µs", "microsecond", "microseconds"], 1e-6],
    [["ms", "millisecond", "milliseconds"], 1e-3],
    [["second", "s", "sec", "secs", "seconds"], 1],
    [["minute", "min", "mins", "minutes"], 60],
    [["hour", "hr", "hrs", "h", "hours"], 3600],
    [["day", "d", "days"], 86400],
    [["week", "wk", "wks", "weeks"], 604800],
    [["month", "months"], 30 * 86400],
    [["year", "yr", "yrs", "years"], 365 * 86400]
  ]);

  // 4. temperature (affine via kelvin)
  registerTemperature(table);

  // 5. area (base: m2)
  registerLinear(table, "area", [
    [["mm2", "sq_mm"], 1e-6],
    [["cm2", "sq_cm"], 1e-4],
    [["m2", "sq_m", "square_meter", "square_metre"], 1],
    [["hectare", "ha", "hectares"], 1e4],
    [["km2", "sq_km"], 1e6],
    [["sq_in", "in2"], INCH_M * INCH_M],
    [["sq_ft", "ft2"], FOOT_M * FOOT_M],
    [["sq_yd", "yd2"], YARD_M * YARD_M],
    [["acre", "acres"], YARD_M * YARD_M * 4840],
    [["sq_mi", "mi2"], MILE_M * MILE_M]
  ]);

  // 6. volume (base: l)
  const US_GALLON_L = 3.785411784;
  registerLinear(table, "volume", [
    [["ml", "mL", "milliliter", "millilitre"], 1e-3],
    [["cl", "cL", "centiliter", "centilitre"], 1e-2],
    [["dl", "dL", "deciliter", "decilitre"], 1e-1],
    [["l", "L", "liter", "litre", "liters", "litres"], 1],
    [["cubic_cm", "cm3", "cc"], 1e-3],
    [["cubic_meter", "m3", "cubic_metre"], 1000],
    [["tsp", "teaspoon", "teaspoons"], US_GALLON_L / 768],
    [["tbsp", "tablespoon", "tablespoons"], US_GALLON_L / 256],
    [["fl_oz", "floz", "fluid_ounce", "fluid_ounces"], US_GALLON_L / 128],
    [["cup", "cups"], US_GALLON_L / 16],
    [["pint", "pt", "pints"], US_GALLON_L / 8],
    [["quart", "qt", "quarts"], US_GALLON_L / 4],
    [["gallon", "gal", "gallons"], US_GALLON_L]
  ]);

  // 7. speed (base: m_per_s)
  registerLinear(table, "speed", [
    [["m_per_s", "m/s", "mps"], 1],
    [["km_per_h", "km/h", "kph", "kmh"], 1000 / 3600],
    [["mph", "mi_per_h"], MILE_M / 3600],
    [["ft_per_s", "ft/s", "fps"], FOOT_M],
    [["knot", "kn", "kt", "knots"], 1852 / 3600]
  ]);

  // 8. force (base: newton)
  const LBF_N = 4.4482216152605;
  registerLinear(table, "force", [
    [["mN", "millinewton"], 1e-3],
    [["newton", "N", "newtons"], 1],
    [["kN", "kilonewton"], 1e3],
    [["lbf", "pound_force"], LBF_N],
    [["dyne", "dyn"], 1e-5]
  ]);

  // 9. energy (base: joule)
  registerLinear(table, "energy", [
    [["joule", "J", "joules"], 1],
    [["kJ", "kj", "kilojoule"], 1e3],
    [["MJ", "megajoule"], 1e6],
    [["cal", "calorie"], 4.184],
    [["kcal", "kilocalorie"], 4184],
    [["wh", "Wh", "watt_hour"], 3600],
    [["kwh", "kWh", "kilowatt_hour"], 3.6e6],
    [["ev", "eV", "electronvolt"], 1.602176634e-19],
    [["btu", "BTU"], 1055.05585262]
  ]);

  // 10. power (base: watt)
  registerLinear(table, "power", [
    [["mW", "milliwatt"], 1e-3],
    [["watt", "W", "watts"], 1],
    [["kW", "kw", "kilowatt"], 1e3],
    [["MW", "megawatt"], 1e6],
    [["hp", "horsepower"], 745.6998715822702]
  ]);

  // 11. pressure (base: pascal)
  registerLinear(table, "pressure", [
    [["pascal", "Pa", "pascals"], 1],
    [["kPa", "kpa", "kilopascal"], 1e3],
    [["MPa", "megapascal"], 1e6],
    [["bar"], 1e5],
    [["mbar", "hPa", "millibar"], 100],
    [["atm", "atmosphere"], 101325],
    [["psi"], LBF_N / (INCH_M * INCH_M)],
    [["torr"], 101325 / 760],
    [["mmHg", "mmhg"], 133.322387415]
  ]);

  // 12. frequency (base: hz)
  registerLinear(table, "frequency", [
    [["hz", "Hz", "hertz"], 1],
    [["kHz", "khz", "kilohertz"], 1e3],
    [["MHz", "mhz", "megahertz"], 1e6],
    [["GHz", "ghz", "gigahertz"], 1e9],
    [["rpm"], 1 / 60]
  ]);

  // 13. angle (base: radian)
  registerLinear(table, "angle", [
    [["radian", "rad", "radians"], 1],
    [["degree", "deg", "degrees", "°"], Math.PI / 180],
    [["arcminute", "arcmin"], Math.PI / (180 * 60)],
    [["arcsecond", "arcsec"], Math.PI / (180 * 3600)],
    [["gradian", "grad", "gon", "gradians"], Math.PI / 200],
    [["turn", "rev", "revolution", "turns"], 2 * Math.PI]
  ]);

  // 14. data_size (base: byte; strict SI 1000^n vs IEC 1024^n; case-sensitive b vs B)
  const KIB = 1024;
  const MIB = 1024 ** 2;
  const GIB = 1024 ** 3;
  const TIB = 1024 ** 4;
  const PIB = 1024 ** 5;
  registerLinear(table, "data_size", [
    [["bit", "bits", "b"], 0.125],
    [["byte", "bytes", "B"], 1],
    [["kb", "kB", "KB", "kilobyte"], 1e3],
    [["mb", "MB", "megabyte"], 1e6],
    [["gb", "GB", "gigabyte"], 1e9],
    [["tb", "TB", "terabyte"], 1e12],
    [["pb", "PB", "petabyte"], 1e15],
    [["kib", "KiB", "kibibyte"], KIB],
    [["mib", "MiB", "mebibyte"], MIB],
    [["gib", "GiB", "gibibyte"], GIB],
    [["tib", "TiB", "tebibyte"], TIB],
    [["pib", "PiB", "pebibyte"], PIB],
    [["kbit", "Kb", "kilobit"], 1e3 / 8],
    [["mbit", "Mbit", "Mb", "megabit"], 1e6 / 8],
    [["gbit", "Gbit", "Gb", "gigabit"], 1e9 / 8],
    [["tbit", "Tbit", "Tb", "terabit"], 1e12 / 8],
    [["pbit", "Pbit", "Pb", "petabit"], 1e15 / 8],
    [["kibit", "Kibit"], KIB / 8],
    [["mibit", "Mibit"], MIB / 8],
    [["gibit", "Gibit"], GIB / 8]
  ]);

  // 15. data_rate (base: bps; case-sensitive b vs B)
  registerLinear(table, "data_rate", [
    [["bps", "bit/s", "b/s"], 1],
    [["kbps", "Kbps", "kb/s", "kbit/s"], 1e3],
    [["mbps", "Mbps", "Mb/s", "Mbit/s"], 1e6],
    [["gbps", "Gbps", "Gb/s", "Gbit/s"], 1e9],
    [["tbps", "Tbps", "Tb/s", "Tbit/s"], 1e12],
    [["Kibps"], KIB],
    [["Mibps"], MIB],
    [["Gibps"], GIB],
    [["Bps", "B/s", "byte/s"], 8],
    [["kBps", "KBps", "kB/s", "KB/s"], 8 * 1e3],
    [["MBps", "MB/s"], 8 * 1e6],
    [["GBps", "GB/s"], 8 * 1e9],
    [["TBps", "TB/s"], 8 * 1e12],
    [["KiBps", "KiB/s"], 8 * KIB],
    [["MiBps", "MiB/s"], 8 * MIB],
    [["GiBps", "GiB/s"], 8 * GIB]
  ]);

  // 16. percentage / quantity / same-currency subunits (dimension-local)
  registerLinear(table, "percentage", [
    [["ratio_unit", "unit_ratio"], 1],
    [["percent", "pct", "%"], 1e-2],
    [["permille", "‰"], 1e-3],
    [["basis_point", "bp", "basis_points"], 1e-4]
  ]);

  registerLinear(table, "quantity", [
    [["piece", "pieces", "unit", "each", "ea"], 1],
    [["pair", "pairs"], 2],
    [["dozen", "doz", "dozens"], 12],
    [["gross"], 144]
  ]);

  registerLinear(table, "currency_usd", [
    [["USD", "usd"], 1],
    [["usd_cent", "USD_cent"], 0.01]
  ]);

  registerLinear(table, "currency_eur", [
    [["EUR", "eur"], 1],
    [["eur_cent", "EUR_cent"], 0.01]
  ]);

  registerLinear(table, "currency_gbp", [
    [["GBP", "gbp"], 1],
    [["gbp_pence", "GBP_pence", "pence"], 0.01]
  ]);

  return table;
}

const UNIT_TABLE: ReadonlyMap<string, UnitSpec> = buildUnitTable();

const CURRENCY_DIMENSIONS: ReadonlySet<UnitDimension> = new Set([
  "currency_usd",
  "currency_eur",
  "currency_gbp"
]);

const CURRENCY_SUBUNITS: Readonly<Record<string, CurrencySubunitInfo>> = {
  USD: { code: "USD", factorToMajor: 1 },
  usd: { code: "USD", factorToMajor: 1 },
  usd_cent: { code: "USD", factorToMajor: 0.01 },
  USD_cent: { code: "USD", factorToMajor: 0.01 },
  EUR: { code: "EUR", factorToMajor: 1 },
  eur: { code: "EUR", factorToMajor: 1 },
  eur_cent: { code: "EUR", factorToMajor: 0.01 },
  EUR_cent: { code: "EUR", factorToMajor: 0.01 },
  GBP: { code: "GBP", factorToMajor: 1 },
  gbp: { code: "GBP", factorToMajor: 1 },
  gbp_pence: { code: "GBP", factorToMajor: 0.01 },
  GBP_pence: { code: "GBP", factorToMajor: 0.01 },
  pence: { code: "GBP", factorToMajor: 0.01 }
};

function isCurrencyDimension(dimension: UnitDimension): boolean {
  return CURRENCY_DIMENSIONS.has(dimension);
}

/** Converts a numeric value between two statically defined compatible units (exact affine Kelvin for temperature). */
export function convertStaticUnitValue(
  value: number,
  fromUnit: string,
  toUnit: string
): number | undefined {
  if (!Number.isFinite(value)) return undefined;
  const fromSpec = UNIT_TABLE.get(fromUnit);
  const toSpec = UNIT_TABLE.get(toUnit);
  if (fromSpec === undefined || toSpec === undefined) return undefined;
  if (fromSpec.dimension !== toSpec.dimension) return undefined;

  if (fromSpec.kind === "temperature" && toSpec.kind === "temperature") {
    const rawKelvin = fromSpec.toKelvin(value);
    if (!Number.isFinite(rawKelvin) || rawKelvin < ABSOLUTE_ZERO_TOLERANCE_K) {
      return undefined;
    }
    const clampedKelvin = rawKelvin < 0 ? 0 : rawKelvin;
    return normalizeComputeNumber(toSpec.fromKelvin(clampedKelvin));
  }

  if (fromSpec.kind === "linear" && toSpec.kind === "linear") {
    const converted = (value * fromSpec.factorToBase) / toSpec.factorToBase;
    return normalizeComputeNumber(converted);
  }

  return undefined;
}

type FxCandidate = {
  readonly id: string;
  readonly rate: number;
  readonly truth: TruthValue;
};

function collectFxCandidates(
  context: UnificationContext,
  fromCode: string,
  toCode: string
): readonly FxCandidate[] {
  const candidates: FxCandidate[] = [];

  const inspect = (id: string, args: readonly FactTerm[], truth: TruthValue): void => {
    if (args.length !== 3) return;
    const fromArg = args[0];
    const toArg = args[1];
    const rateArg = args[2];
    if (
      fromArg?.kind !== "literal" ||
      fromArg.value !== fromCode ||
      toArg?.kind !== "literal" ||
      toArg.value !== toCode ||
      rateArg?.kind !== "literal" ||
      typeof rateArg.value !== "number" ||
      !Number.isFinite(rateArg.value) ||
      rateArg.value <= 0
    ) {
      return;
    }
    candidates.push({ id, rate: rateArg.value, truth });
  };

  for (const obs of context.workingMemory.observationsByPredicate.get("fx_rate") ?? []) {
    inspect(obs.id, obs.args, obs.truth);
  }
  for (const derived of context.derivedFactsByPredicate.get("fx_rate") ?? []) {
    inspect(derived.id, derived.args, derived.truth);
  }
  for (const fact of context.extraFacts) {
    if (fact.predicate === "fx_rate") {
      inspect(fact.id, fact.args, fact.truth ?? "true");
    }
  }
  for (const fact of context.kb.factsByPredicate.get("fx_rate") ?? []) {
    inspect(fact.id, fact.args, fact.truth ?? "true");
  }

  return candidates;
}

function lookupExplicitFxRate(
  context: UnificationContext,
  fromCode: string,
  toCode: string
): number | undefined {
  const candidates = collectFxCandidates(context, fromCode, toCode);
  if (candidates.length === 0) return undefined;

  const rejectedRates = new Set<number>();
  for (const candidate of candidates) {
    if (candidate.truth === "false") {
      rejectedRates.add(candidate.rate);
    }
  }

  const valid = candidates
    .filter((entry) => entry.truth === "true" && !rejectedRates.has(entry.rate))
    .sort((left, right) => compareCodeUnits(left.id, right.id));

  return valid[0]?.rate;
}

function convertViaExplicitFx(
  value: number,
  fromUnit: string,
  toUnit: string,
  context: UnificationContext
): number | undefined {
  const fromSpec = UNIT_TABLE.get(fromUnit);
  const toSpec = UNIT_TABLE.get(toUnit);
  if (fromSpec !== undefined && !isCurrencyDimension(fromSpec.dimension)) return undefined;
  if (toSpec !== undefined && !isCurrencyDimension(toSpec.dimension)) return undefined;

  const directRate = lookupExplicitFxRate(context, fromUnit, toUnit);
  if (directRate !== undefined) {
    return normalizeComputeNumber(value * directRate);
  }

  const fromSubunit = CURRENCY_SUBUNITS[fromUnit];
  const toSubunit = CURRENCY_SUBUNITS[toUnit];
  const fromCode = fromSubunit?.code ?? fromUnit;
  const toCode = toSubunit?.code ?? toUnit;
  const fromFactor = fromSubunit?.factorToMajor ?? 1;
  const toFactor = toSubunit?.factorToMajor ?? 1;

  if (fromCode === fromUnit && toCode === toUnit) return undefined;
  const majorRate = lookupExplicitFxRate(context, fromCode, toCode);
  if (majorRate === undefined) return undefined;
  return normalizeComputeNumber((value * fromFactor * majorRate) / toFactor);
}

function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function buildFactStep(
  id: string,
  sourceId: string,
  atom: FactAtom,
  truth: TruthValue
): DerivationStep {
  return {
    id,
    kind: "fact",
    sourceId,
    atom,
    truth,
    layer: "l1_global",
    evidenceGrade: "promoted"
  };
}

/** Resolves pure deterministic `unit_convert(value, fromUnit, toUnit, result)` assertions. */
export function resolveUnitConvert(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  if (atom.predicate !== "unit_convert" || atom.args.length !== 4) return [];
  const valueTerm = atom.args[0];
  const fromTerm = atom.args[1];
  const toTerm = atom.args[2];
  const resultTerm = atom.args[3];

  if (
    valueTerm?.kind !== "literal" ||
    typeof valueTerm.value !== "number" ||
    !Number.isFinite(valueTerm.value) ||
    fromTerm?.kind !== "literal" ||
    typeof fromTerm.value !== "string" ||
    fromTerm.value.length === 0 ||
    toTerm?.kind !== "literal" ||
    typeof toTerm.value !== "string" ||
    toTerm.value.length === 0 ||
    resultTerm === undefined
  ) {
    return [];
  }

  const fromUnit = fromTerm.value;
  const toUnit = toTerm.value;
  const computed =
    convertStaticUnitValue(valueTerm.value, fromUnit, toUnit) ??
    convertViaExplicitFx(valueTerm.value, fromUnit, toUnit, context);

  if (computed === undefined) return [];

  if (resultTerm.kind === "variable") {
    const groundedAtom: FactAtom = {
      predicate: "unit_convert",
      args: [valueTerm, fromTerm, toTerm, literalTerm(computed)]
    };
    const sourceId = `compute:unit_convert:${valueTerm.value}:${fromUnit}:${toUnit}:${computed}`;
    return [
      {
        id: sourceId,
        atom: groundedAtom,
        truth: "true",
        derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, "true")
      }
    ];
  }

  if (resultTerm.kind === "literal" && typeof resultTerm.value === "number" && Number.isFinite(resultTerm.value)) {
    const truth: TruthValue = computeNumbersEqual(computed, resultTerm.value) ? "true" : "false";
    const groundedAtom: FactAtom = {
      predicate: "unit_convert",
      args: [valueTerm, fromTerm, toTerm, resultTerm]
    };
    const sourceId = `compute:unit_convert:${valueTerm.value}:${fromUnit}:${toUnit}:${resultTerm.value}`;
    return [
      {
        id: sourceId,
        atom: groundedAtom,
        truth,
        derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, truth)
      }
    ];
  }

  return [];
}
