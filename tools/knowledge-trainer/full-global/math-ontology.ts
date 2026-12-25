import {
  conceptLexiconEntrySchema,
  knowledgeFactSchema
} from "../../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  KnowledgeFact,
  KnowledgeLayer,
  LexiconPartOfSpeech,
  Polarity
} from "../../../packages/contracts/src/connections.ts";
import {
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon
} from "../dataset-assembly/index.ts";
import { filterCyclicIsAFacts } from "./is-a-cycle-filter.ts";

export const MATH_ONTOLOGY_SOURCE = "fluxiq-math-ontology" as const;
export const MATH_ONTOLOGY_LICENSE = "Apache-2.0" as const;

const POLYSEMOUS_STEM_WORDS: ReadonlySet<string> = new Set([
  "order", "set", "map", "field", "key", "value", "run", "branch", "tag",
  "merge", "build", "test", "charge", "cell", "base", "power", "work",
  "state", "mode", "mean", "range", "scale", "root", "log", "filter",
  "sort", "patch"
]);

type BinaryFactTuple = readonly [predicate: string, subject: string, object: string];

type MathLexiconTuple = readonly [
  concept: string,
  polarity: Polarity,
  pos: LexiconPartOfSpeech,
  surfaceForms: readonly string[],
  synonyms?: readonly string[]
];

const IS_A_TAXONOMY: readonly (readonly [string, string])[] = [
  // Top-level mathematical branches
  ["number_set", "mathematical_concept"],
  ["number_property", "mathematical_concept"],
  ["arithmetic_operation", "mathematical_concept"],
  ["algebra_concept", "mathematical_concept"],
  ["constraint_concept", "algebra_concept"],
  ["set_theory_concept", "mathematical_concept"],
  ["logic_concept", "mathematical_concept"],
  ["truth_value", "logic_concept"],
  ["logical_operator", "logic_concept"],
  ["statistics_concept", "mathematical_concept"],
  ["geometry_concept", "mathematical_concept"],
  ["angle", "geometry_concept"],
  ["geometric_shape", "geometry_concept"],
  ["quantity_representation", "geometry_concept"],

  // Number systems & properties
  ["natural_number", "number_set"],
  ["integer", "number_set"],
  ["rational_number", "number_set"],
  ["irrational_number", "number_set"],
  ["real_number", "number_set"],
  ["complex_number", "number_set"],
  ["even_number", "number_property"],
  ["odd_number", "number_property"],
  ["positive_number", "number_property"],
  ["negative_number", "number_property"],
  ["zero_value", "number_property"],
  ["prime_number", "number_property"],
  ["composite_number", "number_property"],
  ["finite_number", "number_property"],
  ["infinite_value", "number_property"],

  // Arithmetic operations
  ["addition", "arithmetic_operation"],
  ["subtraction", "arithmetic_operation"],
  ["multiplication", "arithmetic_operation"],
  ["division", "arithmetic_operation"],
  ["modulo_op", "arithmetic_operation"],
  ["exponentiation", "arithmetic_operation"],
  ["logarithm_op", "arithmetic_operation"],
  ["square_root_op", "arithmetic_operation"],
  ["absolute_value_op", "arithmetic_operation"],
  ["increment", "arithmetic_operation"],
  ["decrement", "arithmetic_operation"],
  ["minimum", "arithmetic_operation"],
  ["maximum", "arithmetic_operation"],
  ["ascending", "arithmetic_operation"],
  ["descending", "arithmetic_operation"],
  ["floor_op", "arithmetic_operation"],
  ["ceil_op", "arithmetic_operation"],
  ["rounding_op", "arithmetic_operation"],
  ["summation", "arithmetic_operation"],
  ["ratio_value", "arithmetic_operation"],

  // Algebra & constraints
  ["equation", "algebra_concept"],
  ["inequality", "algebra_concept"],
  ["expression", "algebra_concept"],
  ["variable", "algebra_concept"],
  ["constant", "algebra_concept"],
  ["coefficient", "algebra_concept"],
  ["exponent", "algebra_concept"],
  ["logarithm", "algebra_concept"],
  ["polynomial", "algebra_concept"],
  ["linear_function", "algebra_concept"],
  ["monotonic_increasing", "algebra_concept"],
  ["monotonic_decreasing", "algebra_concept"],
  ["lower_bound", "constraint_concept"],
  ["upper_bound", "constraint_concept"],
  ["interval_range", "constraint_concept"],
  ["tolerance_band", "constraint_concept"],
  ["threshold", "constraint_concept"],
  ["feasible_region", "constraint_concept"],
  ["constraint_rule", "constraint_concept"],
  ["constraint_satisfied", "constraint_concept"],
  ["constraint_violated", "constraint_concept"],
  ["optimization_objective", "constraint_concept"],

  // Set theory & K3 logic
  ["set_collection", "set_theory_concept"],
  ["subset", "set_theory_concept"],
  ["superset", "set_theory_concept"],
  ["empty_set", "set_theory_concept"],
  ["universal_set", "set_theory_concept"],
  ["set_union", "set_theory_concept"],
  ["set_intersection", "set_theory_concept"],
  ["set_complement", "set_theory_concept"],
  ["set_difference", "set_theory_concept"],
  ["cardinality", "set_theory_concept"],
  ["set_membership", "set_theory_concept"],
  ["set_partition", "set_theory_concept"],
  ["true_value", "truth_value"],
  ["false_value", "truth_value"],
  ["unknown_value", "truth_value"],
  ["conjunction", "logical_operator"],
  ["disjunction", "logical_operator"],
  ["negation", "logical_operator"],
  ["implication", "logical_operator"],
  ["logical_equivalence", "logical_operator"],
  ["xor_op", "logical_operator"],
  ["universal_quantifier", "logic_concept"],
  ["existential_quantifier", "logic_concept"],
  ["tautology", "logic_concept"],
  ["contradiction", "logic_concept"],
  ["contingency", "logic_concept"],

  // Probability & statistics
  ["sample", "statistics_concept"],
  ["population", "statistics_concept"],
  ["probability", "statistics_concept"],
  ["probability_distribution", "statistics_concept"],
  ["normal_distribution", "probability_distribution"],
  ["uniform_distribution", "probability_distribution"],
  ["mean", "statistics_concept"],
  ["median", "statistics_concept"],
  ["statistical_mode", "statistics_concept"],
  ["variance", "statistics_concept"],
  ["standard_deviation", "statistics_concept"],
  ["quantile", "statistics_concept"],
  ["quartile", "quantile"],
  ["percentile", "quantile"],
  ["interquartile_range", "statistics_concept"],
  ["baseline", "statistics_concept"],
  ["moving_average", "statistics_concept"],
  ["outlier", "statistics_concept"],
  ["anomaly", "statistics_concept"],
  ["correlation", "statistics_concept"],
  ["causation", "statistics_concept"],
  ["confidence_interval", "statistics_concept"],
  ["p_value", "statistics_concept"],
  ["rate_of_change", "statistics_concept"],
  ["expected_value", "statistics_concept"],
  ["histogram", "statistics_concept"],
  ["skewness", "statistics_concept"],

  // Geometry, vectors & angles
  ["point", "geometry_concept"],
  ["line", "geometry_concept"],
  ["line_segment", "geometry_concept"],
  ["ray", "geometry_concept"],
  ["plane", "geometry_concept"],
  ["polygon", "geometric_shape"],
  ["triangle", "polygon"],
  ["rectangle", "polygon"],
  ["circle", "geometric_shape"],
  ["sphere", "geometric_shape"],
  ["cube", "geometric_shape"],
  ["bounding_box", "geometric_shape"],
  ["vector", "quantity_representation"],
  ["scalar", "quantity_representation"],
  ["magnitude", "geometry_concept"],
  ["direction", "geometry_concept"],
  ["unit_vector", "vector"],
  ["dot_product", "geometry_concept"],
  ["cross_product", "geometry_concept"],
  ["acute_angle", "angle"],
  ["right_angle", "angle"],
  ["obtuse_angle", "angle"],
  ["straight_angle", "angle"],
  ["parallel", "geometry_concept"],
  ["perpendicular", "geometry_concept"],
  ["distance", "geometry_concept"],
  ["area", "geometry_concept"],
  ["volume", "geometry_concept"],
  ["perimeter", "geometry_concept"],
  ["circumference", "geometry_concept"],
  ["centroid", "geometry_concept"],
  ["coordinate_frame", "geometry_concept"],
  ["origin_point", "point"]
];

const SUBSET_CHAIN_FACTS: readonly (readonly [string, string])[] = [
  ["natural_number", "integer"],
  ["integer", "rational_number"],
  ["rational_number", "real_number"],
  ["irrational_number", "real_number"],
  ["real_number", "complex_number"],
  ["even_number", "integer"],
  ["odd_number", "integer"],
  ["prime_number", "natural_number"],
  ["composite_number", "natural_number"],
  ["positive_number", "real_number"],
  ["negative_number", "real_number"],
  ["zero_value", "integer"],
  ["empty_set", "set_collection"]
];

const MUTUALLY_DISJOINT_GROUPS: readonly (readonly string[])[] = [
  ["even_number", "odd_number"],
  ["positive_number", "negative_number", "zero_value"],
  ["prime_number", "composite_number"],
  ["finite_number", "infinite_value"],
  ["rational_number", "irrational_number"],
  ["equation", "inequality"],
  ["monotonic_increasing", "monotonic_decreasing"],
  ["constraint_satisfied", "constraint_violated"],
  ["true_value", "false_value", "unknown_value"],
  ["tautology", "contradiction"],
  ["correlation", "causation"],
  ["outlier", "baseline"],
  ["vector", "scalar"],
  ["acute_angle", "right_angle", "obtuse_angle", "straight_angle"],
  ["parallel", "perpendicular"]
];

const RELATIONAL_FACTS: readonly BinaryFactTuple[] = [
  // Opposite pairs
  ["opposite_of", "addition", "subtraction"],
  ["opposite_of", "multiplication", "division"],
  ["opposite_of", "increment", "decrement"],
  ["opposite_of", "minimum", "maximum"],
  ["opposite_of", "ascending", "descending"],
  ["opposite_of", "floor_op", "ceil_op"],
  ["opposite_of", "exponentiation", "logarithm_op"],
  ["opposite_of", "monotonic_increasing", "monotonic_decreasing"],
  ["opposite_of", "lower_bound", "upper_bound"],
  ["opposite_of", "constraint_satisfied", "constraint_violated"],
  ["opposite_of", "subset", "superset"],
  ["opposite_of", "set_union", "set_intersection"],
  ["opposite_of", "true_value", "false_value"],
  ["opposite_of", "conjunction", "disjunction"],
  ["opposite_of", "universal_quantifier", "existential_quantifier"],
  ["opposite_of", "tautology", "contradiction"],
  ["opposite_of", "parallel", "perpendicular"],
  ["opposite_of", "positive_number", "negative_number"],

  // Mereology (part_of)
  ["part_of", "sample", "population"],
  ["part_of", "coefficient", "expression"],
  ["part_of", "variable", "expression"],
  ["part_of", "lower_bound", "tolerance_band"],
  ["part_of", "upper_bound", "tolerance_band"],
  ["part_of", "lower_bound", "interval_range"],
  ["part_of", "upper_bound", "interval_range"],
  ["part_of", "magnitude", "vector"],
  ["part_of", "direction", "vector"],
  ["part_of", "point", "line_segment"],
  ["part_of", "centroid", "polygon"],
  ["part_of", "origin_point", "coordinate_frame"],

  // Prerequisite / causal / enablement links
  ["requires", "standard_deviation", "variance"],
  ["requires", "confidence_interval", "sample"],
  ["requires", "interquartile_range", "quartile"],
  ["requires", "unit_vector", "magnitude"],
  ["enables", "feasible_region", "constraint_satisfied"],
  ["prevents", "contradiction", "constraint_satisfied"]
];

const MATH_LEXICON_SPECS: readonly MathLexiconTuple[] = [
  // Number systems & arithmetic
  ["natural_number", "neutral", "phrase", ["natural number", "natural numbers", "counting number"]],
  ["integer", "neutral", "noun", ["integer", "integers", "whole number"]],
  ["rational_number", "neutral", "phrase", ["rational number", "rational numbers"]],
  ["irrational_number", "neutral", "phrase", ["irrational number", "irrational numbers"]],
  ["real_number", "neutral", "phrase", ["real number", "real numbers"]],
  ["complex_number", "neutral", "phrase", ["complex number", "complex numbers"]],
  ["even_number", "neutral", "phrase", ["even number", "even integer"]],
  ["odd_number", "neutral", "phrase", ["odd number", "odd integer"]],
  ["positive_number", "positive", "phrase", ["positive number", "positive value", "greater than zero"]],
  ["negative_number", "negative", "phrase", ["negative number", "negative value", "less than zero"]],
  ["zero_value", "neutral", "noun", ["zero", "zero value"]],
  ["prime_number", "neutral", "phrase", ["prime number", "prime integer"]],
  ["composite_number", "neutral", "phrase", ["composite number"]],
  ["finite_number", "neutral", "phrase", ["finite number", "finite value"]],
  ["infinite_value", "neutral", "noun", ["infinity", "infinite value", "unbounded"]],
  ["addition", "neutral", "noun", ["addition", "plus", "sum of"]],
  ["subtraction", "neutral", "noun", ["subtraction", "minus", "subtract"]],
  ["multiplication", "neutral", "noun", ["multiplication", "multiply", "product of"]],
  ["division", "neutral", "noun", ["division", "divide", "quotient"]],
  ["modulo_op", "neutral", "noun", ["modulo", "remainder", "mod op"]],
  ["exponentiation", "neutral", "noun", ["exponentiation", "raise to power"]],
  ["logarithm_op", "neutral", "noun", ["logarithm", "natural log", "log base"]],
  ["square_root_op", "neutral", "phrase", ["square root", "sqrt"]],
  ["absolute_value_op", "neutral", "phrase", ["absolute value", "abs value"]],
  ["increment", "positive", "verb", ["increment", "step up"]],
  ["decrement", "negative", "verb", ["decrement", "step down"]],
  ["minimum", "neutral", "noun", ["minimum", "min value", "lowest value"]],
  ["maximum", "neutral", "noun", ["maximum", "max value", "highest value"]],
  ["ascending", "neutral", "adjective", ["ascending", "increasing order"]],
  ["descending", "neutral", "adjective", ["descending", "decreasing order"]],
  ["floor_op", "neutral", "phrase", ["round down", "floor value"]],
  ["ceil_op", "neutral", "phrase", ["round up", "ceiling value"]],
  ["summation", "neutral", "noun", ["summation", "total sum"]],
  ["ratio_value", "neutral", "noun", ["ratio", "proportion"]],

  // Algebra & constraints
  ["equation", "neutral", "noun", ["equation", "equality relation"]],
  ["inequality", "neutral", "noun", ["inequality", "inequality constraint"]],
  ["expression", "neutral", "noun", ["algebraic expression", "math expression"]],
  ["variable", "neutral", "noun", ["variable", "unknown variable"]],
  ["constant", "neutral", "noun", ["mathematical constant", "fixed constant"]],
  ["coefficient", "neutral", "noun", ["coefficient", "multiplier coefficient"]],
  ["exponent", "neutral", "noun", ["exponent", "power exponent"]],
  ["polynomial", "neutral", "noun", ["polynomial", "polynomial function"]],
  ["linear_function", "neutral", "phrase", ["linear function", "linear model"]],
  ["monotonic_increasing", "positive", "phrase", ["monotonic increasing", "strictly increasing"]],
  ["monotonic_decreasing", "negative", "phrase", ["monotonic decreasing", "strictly decreasing"]],
  ["lower_bound", "neutral", "phrase", ["lower bound", "minimum limit", "min threshold"]],
  ["upper_bound", "neutral", "phrase", ["upper bound", "maximum limit", "max threshold"]],
  ["interval_range", "neutral", "phrase", ["numeric interval", "value range", "range"]],
  ["tolerance_band", "neutral", "phrase", ["tolerance band", "tolerance margin", "allowed tolerance"]],
  ["threshold", "neutral", "noun", ["threshold", "cutoff limit", "limit value"]],
  ["feasible_region", "positive", "phrase", ["feasible region", "valid region"]],
  ["constraint_rule", "neutral", "noun", ["constraint", "mathematical constraint"]],
  ["constraint_satisfied", "positive", "phrase", ["constraint satisfied", "within bounds", "within tolerance"]],
  ["constraint_violated", "negative", "phrase", ["constraint violated", "out of bounds", "exceeds threshold", "tolerance breach"]],
  ["optimization_objective", "neutral", "phrase", ["objective function", "optimization target"]],

  // Set theory & K3 logic
  ["set_collection", "neutral", "phrase", ["mathematical set", "element set", "set"]],
  ["subset", "neutral", "noun", ["subset", "subcollection"]],
  ["superset", "neutral", "noun", ["superset", "supercollection"]],
  ["empty_set", "neutral", "phrase", ["empty set", "null set"]],
  ["universal_set", "neutral", "phrase", ["universal set", "universe of discourse"]],
  ["set_union", "neutral", "phrase", ["set union", "union of sets"]],
  ["set_intersection", "neutral", "phrase", ["set intersection", "intersection of sets"]],
  ["set_complement", "neutral", "phrase", ["set complement", "complement set"]],
  ["set_difference", "neutral", "phrase", ["set difference", "relative complement"]],
  ["cardinality", "neutral", "noun", ["cardinality", "set size"]],
  ["set_membership", "neutral", "phrase", ["set membership", "member of"]],
  ["true_value", "positive", "phrase", ["truth true", "boolean true", "logically true"]],
  ["false_value", "negative", "phrase", ["truth false", "boolean false", "logically false"]],
  ["unknown_value", "neutral", "phrase", ["truth unknown", "indeterminate", "undecided"]],
  ["conjunction", "neutral", "noun", ["conjunction", "logical and"]],
  ["disjunction", "neutral", "noun", ["disjunction", "logical or"]],
  ["negation", "neutral", "noun", ["negation", "logical not"]],
  ["implication", "neutral", "noun", ["implication", "logical implies"]],
  ["logical_equivalence", "neutral", "phrase", ["logical equivalence", "if and only if", "biconditional"]],
  ["xor_op", "neutral", "phrase", ["exclusive or", "logical xor"]],
  ["universal_quantifier", "neutral", "phrase", ["universal quantifier", "for all"]],
  ["existential_quantifier", "neutral", "phrase", ["existential quantifier", "there exists"]],
  ["tautology", "positive", "noun", ["tautology", "always true"]],
  ["contradiction", "negative", "noun", ["contradiction", "always false", "logical contradiction"]],

  // Probability & statistics
  ["sample", "neutral", "noun", ["statistical sample", "sample set"]],
  ["population", "neutral", "noun", ["statistical population", "full population"]],
  ["probability", "neutral", "noun", ["probability", "likelihood"]],
  ["probability_distribution", "neutral", "phrase", ["probability distribution", "distribution"]],
  ["normal_distribution", "neutral", "phrase", ["normal distribution", "gaussian distribution"]],
  ["uniform_distribution", "neutral", "phrase", ["uniform distribution"]],
  ["mean", "neutral", "phrase", ["arithmetic mean", "average value", "mean"]],
  ["median", "neutral", "noun", ["median", "middle value"]],
  ["statistical_mode", "neutral", "phrase", ["statistical mode", "most frequent value", "mode"]],
  ["variance", "neutral", "noun", ["variance", "statistical variance"]],
  ["standard_deviation", "neutral", "phrase", ["standard deviation", "std dev", "stdev"]],
  ["quantile", "neutral", "noun", ["quantile", "quantiles"]],
  ["quartile", "neutral", "noun", ["quartile", "quartiles"]],
  ["percentile", "neutral", "noun", ["percentile", "percentiles"]],
  ["interquartile_range", "neutral", "phrase", ["interquartile range", "iqr"]],
  ["baseline", "neutral", "noun", ["baseline", "reference baseline"]],
  ["moving_average", "neutral", "phrase", ["moving average", "rolling average"]],
  ["outlier", "negative", "noun", ["outlier", "statistical outlier"]],
  ["anomaly", "negative", "noun", ["anomaly", "anomalous reading"]],
  ["correlation", "neutral", "noun", ["correlation", "statistical correlation"]],
  ["causation", "neutral", "noun", ["causation", "causal relationship"]],
  ["confidence_interval", "neutral", "phrase", ["confidence interval", "confidence band"]],
  ["p_value", "neutral", "phrase", ["p value", "significance probability"]],
  ["rate_of_change", "neutral", "phrase", ["rate of change", "derivative rate", "slope"]],
  ["expected_value", "neutral", "phrase", ["expected value", "expectation value"]],
  ["histogram", "neutral", "noun", ["histogram", "frequency histogram"]],
  ["skewness", "neutral", "noun", ["skewness", "distribution skew"]],

  // Geometry, vectors & angles
  ["point", "neutral", "phrase", ["geometric point", "coordinate point"]],
  ["line", "neutral", "phrase", ["geometric line", "straight line"]],
  ["line_segment", "neutral", "phrase", ["line segment", "segment length"]],
  ["plane", "neutral", "phrase", ["geometric plane", "coordinate plane"]],
  ["polygon", "neutral", "noun", ["polygon", "polygonal region"]],
  ["triangle", "neutral", "noun", ["triangle", "triangular shape"]],
  ["rectangle", "neutral", "noun", ["rectangle", "rectangular region"]],
  ["circle", "neutral", "noun", ["circle", "circular region"]],
  ["sphere", "neutral", "noun", ["sphere", "spherical volume"]],
  ["cube", "neutral", "noun", ["cube", "cubic volume"]],
  ["bounding_box", "neutral", "phrase", ["bounding box", "axis aligned box", "bbox"]],
  ["vector", "neutral", "noun", ["vector", "direction vector"]],
  ["scalar", "neutral", "noun", ["scalar", "scalar quantity"]],
  ["magnitude", "neutral", "noun", ["magnitude", "vector norm", "euclidean norm"]],
  ["direction", "neutral", "noun", ["direction", "heading vector"]],
  ["unit_vector", "neutral", "phrase", ["unit vector", "normalized vector"]],
  ["dot_product", "neutral", "phrase", ["dot product", "inner product"]],
  ["cross_product", "neutral", "phrase", ["cross product", "vector product"]],
  ["angle", "neutral", "noun", ["angle", "angular measure"]],
  ["acute_angle", "neutral", "phrase", ["acute angle"]],
  ["right_angle", "neutral", "phrase", ["right angle", "ninety degrees"]],
  ["obtuse_angle", "neutral", "phrase", ["obtuse angle"]],
  ["straight_angle", "neutral", "phrase", ["straight angle", "one eighty degrees"]],
  ["parallel", "neutral", "adjective", ["parallel", "parallel lines"]],
  ["perpendicular", "neutral", "adjective", ["perpendicular", "orthogonal"]],
  ["distance", "neutral", "noun", ["distance", "euclidean distance"]],
  ["area", "neutral", "noun", ["surface area", "planar area"]],
  ["volume", "neutral", "noun", ["geometric volume", "spatial volume"]],
  ["perimeter", "neutral", "noun", ["perimeter", "boundary length"]],
  ["circumference", "neutral", "noun", ["circumference", "circle perimeter"]],
  ["centroid", "neutral", "noun", ["centroid", "center of mass"]],
  ["coordinate_frame", "neutral", "phrase", ["coordinate frame", "reference frame"]]
];

export type MathOntologyOptions = {
  readonly layer?: KnowledgeLayer;
};

export type MathOntologyStats = {
  readonly conceptCount: number;
  readonly factCount: number;
  readonly disjointFacts: number;
  readonly subsetFacts: number;
  readonly lexiconEntries: number;
};

export type MathOntologyResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: MathOntologyStats;
};

function hasPolysemousSingleWord(forms: readonly string[]): boolean {
  return forms.some((form) => POLYSEMOUS_STEM_WORDS.has(form.trim().toLowerCase()));
}

function stripSingleCharForms(forms: readonly string[]): readonly string[] {
  return forms.filter((form) => form.trim().length >= 2);
}

/**
 * Deterministically builds the strictly permissive (`Apache-2.0`) domain-neutral L1
 * Mathematics ontology covering number systems, algebra/constraints, set theory & K3 logic,
 * probability/statistics, and geometry/vectors/angles.
 */
export function buildMathOntology(options: MathOntologyOptions = {}): MathOntologyResult {
  const layer = options.layer ?? "l1_global";
  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactIds = new Set<string>();
  const concepts = new Set<string>();

  const pushFact = (id: string, predicate: string, subject: string, object: string): void => {
    if (seenFactIds.has(id)) return;
    seenFactIds.add(id);
    concepts.add(subject);
    concepts.add(object);
    rawFacts.push(
      knowledgeFactSchema.parse({
        id,
        predicate,
        args: [
          { kind: "literal", value: subject },
          { kind: "literal", value: object }
        ],
        layer,
        evidenceGrade: "promoted",
        source: MATH_ONTOLOGY_SOURCE,
        license: MATH_ONTOLOGY_LICENSE
      })
    );
  };

  for (const [child, parent] of IS_A_TAXONOMY) {
    pushFact(`l1.math.is_a.${child}.${parent}`, "is_a", child, parent);
  }

  let subsetFacts = 0;
  for (const [sub, sup] of SUBSET_CHAIN_FACTS) {
    pushFact(`l1.math.subset_of.${sub}.${sup}`, "subset_of", sub, sup);
    subsetFacts += 1;
  }

  let disjointFacts = 0;
  for (const group of MUTUALLY_DISJOINT_GROUPS) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const left = group[i];
        const right = group[j];
        if (left === undefined || right === undefined) continue;
        pushFact(`l1.math.disjoint_with.${left}.${right}`, "disjoint_with", left, right);
        disjointFacts += 1;
      }
    }
  }

  for (const [predicate, subject, object] of RELATIONAL_FACTS) {
    pushFact(`l1.math.${predicate}.${subject}.${object}`, predicate, subject, object);
  }

  for (const [concept, polarity, partOfSpeech, surfaceForms, synonyms] of MATH_LEXICON_SPECS) {
    const cleanSurfaceForms = stripSingleCharForms(surfaceForms);
    const cleanSynonyms = synonyms !== undefined ? stripSingleCharForms(synonyms) : [];
    if (cleanSurfaceForms.length === 0) continue;
    const allForms = [...cleanSurfaceForms, ...cleanSynonyms];
    const matchWeight = hasPolysemousSingleWord(allForms) ? 0.75 : 0.95;

    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id: `l1.math.lex.${concept}`,
        concept,
        surfaceForms: [...cleanSurfaceForms],
        polarity,
        partOfSpeech,
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight,
        ...(cleanSynonyms.length > 0 ? { synonyms: [...cleanSynonyms] } : {}),
        source: MATH_ONTOLOGY_SOURCE,
        license: MATH_ONTOLOGY_LICENSE
      })
    );
  }

  const neutralFacts = filterDomainNeutralFacts(rawFacts);
  const acyclicFacts = filterCyclicIsAFacts(neutralFacts.kept);
  const neutralLexicon = filterDomainNeutralLexicon(rawLexicon);

  return {
    facts: acyclicFacts.keptFacts,
    lexicon: neutralLexicon.kept,
    stats: {
      conceptCount: concepts.size,
      factCount: acyclicFacts.keptFacts.length,
      disjointFacts,
      subsetFacts,
      lexiconEntries: neutralLexicon.kept.length
    }
  };
}
