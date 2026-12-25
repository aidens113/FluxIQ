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

export const SCIENCE_ONTOLOGY_SOURCE = "fluxiq-science-ontology" as const;
export const NIST_CODATA_SOURCE = "nist-codata-2022" as const;
export const PUBCHEM_PERIODIC_SOURCE = "pubchem-periodic-table" as const;
export const SCIENCE_ONTOLOGY_LICENSE = "Apache-2.0" as const;
export const PUBLIC_DOMAIN_LICENSE = "CC0-1.0" as const;

const POLYSEMOUS_STEM_WORDS: ReadonlySet<string> = new Set([
  "order", "set", "map", "field", "key", "value", "run", "branch", "tag",
  "merge", "build", "test", "charge", "cell", "base", "power", "work",
  "state", "mode", "mean", "range", "scale", "root", "log", "filter",
  "sort", "patch"
]);

type ElementCategory = "metal" | "nonmetal" | "metalloid" | "noble_gas";
type MatterState = "solid" | "liquid" | "gas";
type PeriodicElementTuple = readonly [z: number, symbol: string, name: string, category: ElementCategory, state: MatterState];
type PhysicalConstantTuple = readonly [name: string, value: number, unit: string];
type BinaryFactTuple = readonly [predicate: string, subject: string, object: string];
type ScienceLexiconTuple = readonly [
  concept: string,
  polarity: Polarity,
  pos: LexiconPartOfSpeech,
  surfaceForms: readonly string[],
  synonyms?: readonly string[]
];

/** Exact NIST CODATA 2022 public-domain fundamental & standard physical constants (20 facts). */
const NIST_CODATA_2022_CONSTANTS: readonly PhysicalConstantTuple[] = [
  ["speed_of_light_vacuum", 299792458, "m_per_s"],
  ["standard_gravity", 9.80665, "m_per_s2"],
  ["planck_constant", 6.62607015e-34, "J_s"],
  ["boltzmann_constant", 1.380649e-23, "J_per_K"],
  ["avogadro_constant", 6.02214076e23, "per_mol"],
  ["molar_gas_constant", 8.314462618, "J_per_mol_K"],
  ["elementary_charge", 1.602176634e-19, "coulomb"],
  ["standard_atmosphere", 101325, "pascal"],
  ["absolute_zero_celsius", -273.15, "celsius"],
  ["water_freezing_celsius", 0, "celsius"],
  ["water_boiling_celsius", 100, "celsius"],
  ["water_freezing_kelvin", 273.15, "kelvin"],
  ["water_boiling_kelvin", 373.15, "kelvin"],
  ["standard_temp_kelvin", 273.15, "kelvin"],
  ["vacuum_permittivity", 8.8541878188e-12, "F_per_m"],
  ["vacuum_permeability", 1.25663706127e-6, "N_per_A2"],
  ["faraday_constant", 96485.33212, "C_per_mol"],
  ["stefan_boltzmann_constant", 5.670374419e-8, "W_per_m2_K4"],
  ["electron_mass", 9.1093837139e-31, "kg"],
  ["proton_mass", 1.67262192595e-27, "kg"]
];

/** Complete 118-element IUPAC / PubChem Public Domain periodic table (Z = 1..118). */
const PERIODIC_TABLE_ELEMENTS: readonly PeriodicElementTuple[] = [
  [1, "H", "hydrogen", "nonmetal", "gas"], [2, "He", "helium", "noble_gas", "gas"],
  [3, "Li", "lithium", "metal", "solid"], [4, "Be", "beryllium", "metal", "solid"],
  [5, "B", "boron", "metalloid", "solid"], [6, "C", "carbon", "nonmetal", "solid"],
  [7, "N", "nitrogen", "nonmetal", "gas"], [8, "O", "oxygen", "nonmetal", "gas"],
  [9, "F", "fluorine", "nonmetal", "gas"], [10, "Ne", "neon", "noble_gas", "gas"],
  [11, "Na", "sodium", "metal", "solid"], [12, "Mg", "magnesium", "metal", "solid"],
  [13, "Al", "aluminum", "metal", "solid"], [14, "Si", "silicon", "metalloid", "solid"],
  [15, "P", "phosphorus", "nonmetal", "solid"], [16, "S", "sulfur", "nonmetal", "solid"],
  [17, "Cl", "chlorine", "nonmetal", "gas"], [18, "Ar", "argon", "noble_gas", "gas"],
  [19, "K", "potassium", "metal", "solid"], [20, "Ca", "calcium", "metal", "solid"],
  [21, "Sc", "scandium", "metal", "solid"], [22, "Ti", "titanium", "metal", "solid"],
  [23, "V", "vanadium", "metal", "solid"], [24, "Cr", "chromium", "metal", "solid"],
  [25, "Mn", "manganese", "metal", "solid"], [26, "Fe", "iron", "metal", "solid"],
  [27, "Co", "cobalt", "metal", "solid"], [28, "Ni", "nickel", "metal", "solid"],
  [29, "Cu", "copper", "metal", "solid"], [30, "Zn", "zinc", "metal", "solid"],
  [31, "Ga", "gallium", "metal", "solid"], [32, "Ge", "germanium", "metalloid", "solid"],
  [33, "As", "arsenic", "metalloid", "solid"], [34, "Se", "selenium", "nonmetal", "solid"],
  [35, "Br", "bromine", "nonmetal", "liquid"], [36, "Kr", "krypton", "noble_gas", "gas"],
  [37, "Rb", "rubidium", "metal", "solid"], [38, "Sr", "strontium", "metal", "solid"],
  [39, "Y", "yttrium", "metal", "solid"], [40, "Zr", "zirconium", "metal", "solid"],
  [41, "Nb", "niobium", "metal", "solid"], [42, "Mo", "molybdenum", "metal", "solid"],
  [43, "Tc", "technetium", "metal", "solid"], [44, "Ru", "ruthenium", "metal", "solid"],
  [45, "Rh", "rhodium", "metal", "solid"], [46, "Pd", "palladium", "metal", "solid"],
  [47, "Ag", "silver", "metal", "solid"], [48, "Cd", "cadmium", "metal", "solid"],
  [49, "In", "indium", "metal", "solid"], [50, "Sn", "tin", "metal", "solid"],
  [51, "Sb", "antimony", "metalloid", "solid"], [52, "Te", "tellurium", "metalloid", "solid"],
  [53, "I", "iodine", "nonmetal", "solid"], [54, "Xe", "xenon", "noble_gas", "gas"],
  [55, "Cs", "cesium", "metal", "solid"], [56, "Ba", "barium", "metal", "solid"],
  [57, "La", "lanthanum", "metal", "solid"], [58, "Ce", "cerium", "metal", "solid"],
  [59, "Pr", "praseodymium", "metal", "solid"], [60, "Nd", "neodymium", "metal", "solid"],
  [61, "Pm", "promethium", "metal", "solid"], [62, "Sm", "samarium", "metal", "solid"],
  [63, "Eu", "europium", "metal", "solid"], [64, "Gd", "gadolinium", "metal", "solid"],
  [65, "Tb", "terbium", "metal", "solid"], [66, "Dy", "dysprosium", "metal", "solid"],
  [67, "Ho", "holmium", "metal", "solid"], [68, "Er", "erbium", "metal", "solid"],
  [69, "Tm", "thulium", "metal", "solid"], [70, "Yb", "ytterbium", "metal", "solid"],
  [71, "Lu", "lutetium", "metal", "solid"], [72, "Hf", "hafnium", "metal", "solid"],
  [73, "Ta", "tantalum", "metal", "solid"], [74, "W", "tungsten", "metal", "solid"],
  [75, "Re", "rhenium", "metal", "solid"], [76, "Os", "osmium", "metal", "solid"],
  [77, "Ir", "iridium", "metal", "solid"], [78, "Pt", "platinum", "metal", "solid"],
  [79, "Au", "gold", "metal", "solid"], [80, "Hg", "mercury", "metal", "liquid"],
  [81, "Tl", "thallium", "metal", "solid"], [82, "Pb", "lead", "metal", "solid"],
  [83, "Bi", "bismuth", "metal", "solid"], [84, "Po", "polonium", "metalloid", "solid"],
  [85, "At", "astatine", "metalloid", "solid"], [86, "Rn", "radon", "noble_gas", "gas"],
  [87, "Fr", "francium", "metal", "solid"], [88, "Ra", "radium", "metal", "solid"],
  [89, "Ac", "actinium", "metal", "solid"], [90, "Th", "thorium", "metal", "solid"],
  [91, "Pa", "protactinium", "metal", "solid"], [92, "U", "uranium", "metal", "solid"],
  [93, "Np", "neptunium", "metal", "solid"], [94, "Pu", "plutonium", "metal", "solid"],
  [95, "Am", "americium", "metal", "solid"], [96, "Cm", "curium", "metal", "solid"],
  [97, "Bk", "berkelium", "metal", "solid"], [98, "Cf", "californium", "metal", "solid"],
  [99, "Es", "einsteinium", "metal", "solid"], [100, "Fm", "fermium", "metal", "solid"],
  [101, "Md", "mendelevium", "metal", "solid"], [102, "No", "nobelium", "metal", "solid"],
  [103, "Lr", "lawrencium", "metal", "solid"], [104, "Rf", "rutherfordium", "metal", "solid"],
  [105, "Db", "dubnium", "metal", "solid"], [106, "Sg", "seaborgium", "metal", "solid"],
  [107, "Bh", "bohrium", "metal", "solid"], [108, "Hs", "hassium", "metal", "solid"],
  [109, "Mt", "meitnerium", "metal", "solid"], [110, "Ds", "darmstadtium", "metal", "solid"],
  [111, "Rg", "roentgenium", "metal", "solid"], [112, "Cn", "copernicium", "metal", "solid"],
  [113, "Nh", "nihonium", "metal", "solid"], [114, "Fl", "flerovium", "metal", "solid"],
  [115, "Mc", "moscovium", "metal", "solid"], [116, "Lv", "livermorium", "metal", "solid"],
  [117, "Ts", "tennessine", "metalloid", "solid"], [118, "Og", "oganesson", "noble_gas", "solid"]
];

const IS_A_TAXONOMY: readonly (readonly [string, string])[] = [
  // Top-level science domains
  ["physics_concept", "scientific_concept"],
  ["chemistry_concept", "scientific_concept"],
  ["biology_concept", "scientific_concept"],
  ["metrology_concept", "scientific_concept"],
  ["scientific_method_concept", "scientific_concept"],
  ["environment_telemetry", "scientific_concept"],

  // Physics: kinematics, mechanics, thermodynamics, electromagnetism & waves
  ["kinematics_quantity", "physics_concept"],
  ["position", "kinematics_quantity"],
  ["displacement", "kinematics_quantity"],
  ["velocity", "kinematics_quantity"],
  ["acceleration", "kinematics_quantity"],
  ["angular_velocity", "kinematics_quantity"],

  ["mechanics_quantity", "physics_concept"],
  ["mass", "mechanics_quantity"],
  ["momentum", "mechanics_quantity"],
  ["force", "mechanics_quantity"],
  ["torque", "mechanics_quantity"],
  ["friction", "mechanics_quantity"],
  ["gravity", "mechanics_quantity"],
  ["pressure", "mechanics_quantity"],
  ["density", "mechanics_quantity"],
  ["mechanical_work", "mechanics_quantity"],
  ["kinetic_energy", "mechanics_quantity"],
  ["potential_energy", "mechanics_quantity"],
  ["mechanical_power", "mechanics_quantity"],
  ["efficiency", "mechanics_quantity"],

  ["thermodynamics_concept", "physics_concept"],
  ["temperature", "thermodynamics_concept"],
  ["thermal_heat", "thermodynamics_concept"],
  ["entropy", "thermodynamics_concept"],
  ["thermal_conductivity", "thermodynamics_concept"],
  ["melting_point", "thermodynamics_concept"],
  ["boiling_point", "thermodynamics_concept"],
  ["freezing_point", "thermodynamics_concept"],
  ["state_of_matter", "thermodynamics_concept"],
  ["solid", "state_of_matter"],
  ["liquid", "state_of_matter"],
  ["gas", "state_of_matter"],
  ["plasma", "state_of_matter"],
  ["phase_transition", "thermodynamics_concept"],
  ["melting", "phase_transition"],
  ["freezing", "phase_transition"],
  ["evaporation", "phase_transition"],
  ["condensation", "phase_transition"],
  ["sublimation", "phase_transition"],
  ["deposition", "phase_transition"],

  ["electromagnetism_concept", "physics_concept"],
  ["electric_charge", "electromagnetism_concept"],
  ["voltage", "electromagnetism_concept"],
  ["electric_current", "electromagnetism_concept"],
  ["electrical_resistance", "electromagnetism_concept"],
  ["capacitance", "electromagnetism_concept"],
  ["magnetic_field", "electromagnetism_concept"],
  ["frequency", "electromagnetism_concept"],
  ["wavelength", "electromagnetism_concept"],
  ["amplitude", "electromagnetism_concept"],
  ["signal_to_noise_ratio", "electromagnetism_concept"],
  ["attenuation", "electromagnetism_concept"],
  ["electrical_material", "electromagnetism_concept"],
  ["conductor", "electrical_material"],
  ["insulator", "electrical_material"],
  ["semiconductor", "electrical_material"],

  // SI base & derived quantities
  ["si_base_quantity", "metrology_concept"],
  ["si_derived_quantity", "metrology_concept"],
  ["si_length", "si_base_quantity"],
  ["si_mass", "si_base_quantity"],
  ["si_time", "si_base_quantity"],
  ["si_electric_current", "si_base_quantity"],
  ["si_thermodynamic_temperature", "si_base_quantity"],
  ["si_amount_of_substance", "si_base_quantity"],
  ["si_luminous_intensity", "si_base_quantity"],
  ["si_area", "si_derived_quantity"],
  ["si_volume", "si_derived_quantity"],
  ["si_speed", "si_derived_quantity"],
  ["si_force", "si_derived_quantity"],
  ["si_energy", "si_derived_quantity"],
  ["si_power", "si_derived_quantity"],
  ["si_pressure", "si_derived_quantity"],
  ["si_frequency", "si_derived_quantity"],
  ["physical_constant", "metrology_concept"],

  // Chemistry: elements, compounds, aqueous, reactions, UN GHS hazards
  ["chemical_element", "chemistry_concept"],
  ["metal", "chemical_element"],
  ["nonmetal", "chemical_element"],
  ["metalloid", "chemical_element"],
  ["noble_gas", "chemical_element"],
  ["chemical_compound", "chemistry_concept"],
  ["aqueous_class", "chemistry_concept"],
  ["acid", "aqueous_class"],
  ["neutral_solution", "aqueous_class"],
  ["base_alkali", "aqueous_class"],
  ["ghs_hazard_class", "chemistry_concept"],
  ["flammable", "ghs_hazard_class"],
  ["oxidizer", "ghs_hazard_class"],
  ["corrosive", "ghs_hazard_class"],
  ["toxic", "ghs_hazard_class"],
  ["compressed_gas", "ghs_hazard_class"],
  ["explosive", "ghs_hazard_class"],
  ["biohazard", "ghs_hazard_class"],
  ["radioactive", "ghs_hazard_class"],
  ["environmental_hazard", "ghs_hazard_class"],

  // Practical chemical compounds
  ["water", "chemical_compound"],
  ["water", "neutral_solution"],
  ["oxygen_gas", "chemical_compound"],
  ["oxygen_gas", "oxidizer"],
  ["nitrogen_gas", "chemical_compound"],
  ["carbon_dioxide", "chemical_compound"],
  ["hydrogen_gas", "chemical_compound"],
  ["hydrogen_gas", "flammable"],
  ["methane", "chemical_compound"],
  ["methane", "flammable"],
  ["ammonia", "chemical_compound"],
  ["ammonia", "base_alkali"],
  ["ammonia", "toxic"],
  ["ethanol", "chemical_compound"],
  ["ethanol", "flammable"],
  ["acetone", "chemical_compound"],
  ["acetone", "flammable"],
  ["sodium_chloride", "chemical_compound"],
  ["sodium_chloride", "neutral_solution"],
  ["hydrochloric_acid", "chemical_compound"],
  ["hydrochloric_acid", "acid"],
  ["hydrochloric_acid", "corrosive"],
  ["sulfuric_acid", "chemical_compound"],
  ["sulfuric_acid", "acid"],
  ["sulfuric_acid", "corrosive"],
  ["acetic_acid", "chemical_compound"],
  ["acetic_acid", "acid"],
  ["sodium_hydroxide", "chemical_compound"],
  ["sodium_hydroxide", "base_alkali"],
  ["sodium_hydroxide", "corrosive"],
  ["sodium_bicarbonate", "chemical_compound"],
  ["sodium_bicarbonate", "base_alkali"],
  ["hydrogen_peroxide", "chemical_compound"],
  ["hydrogen_peroxide", "oxidizer"],
  ["ph_scale", "chemistry_concept"],
  ["concentration", "chemistry_concept"],
  ["molarity", "concentration"],
  ["ppm", "concentration"],
  ["solubility", "chemistry_concept"],
  ["catalyst", "chemistry_concept"],
  ["chemical_reaction", "chemistry_concept"],
  ["oxidation", "chemical_reaction"],
  ["reduction", "chemical_reaction"],
  ["exothermic", "chemical_reaction"],
  ["endothermic", "chemical_reaction"],
  ["exothermic_reaction", "exothermic"],
  ["fire_hazard", "chemistry_concept"],
  ["ignition_source", "chemistry_concept"],
  ["chemical_ppe", "chemistry_concept"],
  ["hazard_incompatibility", "chemistry_concept"],

  // Biology hierarchy
  ["molecule", "biology_concept"],
  ["organelle", "biology_concept"],
  ["cell", "biology_concept"],
  ["tissue", "biology_concept"],
  ["organ", "biology_concept"],
  ["organism", "biology_concept"],
  ["population", "biology_concept"],
  ["ecosystem", "biology_concept"],

  // Telemetry & sensors/calibration
  ["ambient_temperature", "environment_telemetry"],
  ["relative_humidity", "environment_telemetry"],
  ["barometric_pressure", "environment_telemetry"],
  ["wind_speed", "environment_telemetry"],
  ["precipitation", "environment_telemetry"],
  ["air_quality_index", "environment_telemetry"],
  ["sensor", "metrology_concept"],
  ["actuator", "metrology_concept"],
  ["instrument", "metrology_concept"],
  ["calibration", "metrology_concept"],
  ["sensor_drift", "metrology_concept"],
  ["measurement_error", "metrology_concept"],
  ["sampling_rate", "metrology_concept"],
  ["sensor_resolution", "metrology_concept"],
  ["signal", "metrology_concept"],
  ["background_noise", "metrology_concept"],
  ["sensor_saturation", "metrology_concept"],
  ["accurate_measurement", "metrology_concept"],

  // Scientific method
  ["hypothesis", "scientific_method_concept"],
  ["prediction", "scientific_method_concept"],
  ["experiment", "scientific_method_concept"],
  ["scientific_observation", "scientific_method_concept"],
  ["measurement", "scientific_method_concept"],
  ["control_group", "scientific_method_concept"],
  ["treatment_group", "scientific_method_concept"],
  ["independent_variable", "scientific_method_concept"],
  ["dependent_variable", "scientific_method_concept"],
  ["confounding_variable", "scientific_method_concept"],
  ["reproducibility", "scientific_method_concept"],
  ["falsifiability", "scientific_method_concept"],
  ["statistically_significant", "scientific_method_concept"],
  ["correlation", "scientific_method_concept"],
  ["causation", "scientific_method_concept"]
];

const MUTUALLY_DISJOINT_GROUPS: readonly (readonly string[])[] = [
  ["solid", "liquid", "gas", "plasma"],
  ["conductor", "insulator"],
  ["metal", "nonmetal", "metalloid", "noble_gas"],
  ["acid", "neutral_solution", "base_alkali"],
  ["exothermic", "endothermic"],
  ["control_group", "treatment_group"],
  ["independent_variable", "dependent_variable"],
  ["correlation", "causation"]
];

const RELATIONAL_FACTS: readonly BinaryFactTuple[] = [
  // Phase-change & chemistry opposite pairs
  ["opposite_of", "melting", "freezing"],
  ["opposite_of", "evaporation", "condensation"],
  ["opposite_of", "sublimation", "deposition"],
  ["opposite_of", "oxidation", "reduction"],
  ["opposite_of", "exothermic", "endothermic"],
  ["opposite_of", "acid", "base_alkali"],

  // SI quantity -> measurement dimension links
  ["measured_in_dimension", "si_length", "length"],
  ["measured_in_dimension", "si_mass", "mass"],
  ["measured_in_dimension", "si_time", "time"],
  ["measured_in_dimension", "si_thermodynamic_temperature", "temperature"],
  ["measured_in_dimension", "si_area", "area"],
  ["measured_in_dimension", "si_volume", "volume"],
  ["measured_in_dimension", "si_speed", "speed"],
  ["measured_in_dimension", "si_force", "force"],
  ["measured_in_dimension", "si_energy", "energy"],
  ["measured_in_dimension", "si_power", "power"],
  ["measured_in_dimension", "si_pressure", "pressure"],
  ["measured_in_dimension", "si_frequency", "frequency"],

  // UN GHS hazard incompatibilities & safety axioms
  ["incompatible_with", "flammable", "oxidizer"],
  ["incompatible_with", "oxidizer", "flammable"],
  ["incompatible_with", "acid", "base_alkali"],
  ["incompatible_with", "base_alkali", "acid"],
  ["incompatible_with", "flammable", "ignition_source"],
  ["incompatible_with", "ignition_source", "flammable"],
  ["causes", "ignition_source", "fire_hazard"],
  ["requires", "corrosive", "chemical_ppe"],
  ["prevents", "hazard_incompatibility", "mix_reagents"],

  // Biology part_of hierarchy
  ["part_of", "molecule", "organelle"],
  ["part_of", "organelle", "cell"],
  ["part_of", "cell", "tissue"],
  ["part_of", "tissue", "organ"],
  ["part_of", "organ", "organism"],
  ["part_of", "organism", "population"],
  ["part_of", "population", "ecosystem"],

  // Sensors, calibration & scientific method
  ["requires", "accurate_measurement", "calibration"],
  ["enables", "calibration", "accurate_measurement"],
  ["causes", "sensor_drift", "measurement_error"],
  ["prevents", "sensor_drift", "accurate_measurement"],
  ["requires", "reproducibility", "experiment"]
];

const SCIENCE_LEXICON_SPECS: readonly ScienceLexiconTuple[] = [
  // Physics
  ["velocity", "neutral", "noun", ["velocity", "linear velocity"]],
  ["acceleration", "neutral", "noun", ["acceleration", "accel rate"]],
  ["momentum", "neutral", "noun", ["momentum", "linear momentum"]],
  ["force", "neutral", "noun", ["mechanical force", "applied force"]],
  ["torque", "neutral", "noun", ["torque", "rotational force"]],
  ["friction", "neutral", "noun", ["friction", "frictional resistance"]],
  ["gravity", "neutral", "noun", ["gravity", "gravitational acceleration"]],
  ["pressure", "neutral", "noun", ["pressure", "fluid pressure"]],
  ["density", "neutral", "noun", ["density", "mass density"]],
  ["mechanical_work", "neutral", "phrase", ["mechanical work", "physical work", "work"]],
  ["kinetic_energy", "neutral", "phrase", ["kinetic energy"]],
  ["potential_energy", "neutral", "phrase", ["potential energy"]],
  ["mechanical_power", "neutral", "phrase", ["mechanical power", "power output", "power"]],
  ["efficiency", "positive", "noun", ["efficiency", "thermal efficiency"]],
  ["temperature", "neutral", "noun", ["temperature", "thermal reading"]],
  ["thermal_heat", "neutral", "phrase", ["thermal heat", "heat energy"]],
  ["entropy", "neutral", "noun", ["entropy", "thermodynamic entropy"]],
  ["melting_point", "neutral", "phrase", ["melting point"]],
  ["boiling_point", "neutral", "phrase", ["boiling point"]],
  ["freezing_point", "neutral", "phrase", ["freezing point"]],
  ["solid", "neutral", "phrase", ["solid state", "solid phase"]],
  ["liquid", "neutral", "phrase", ["liquid state", "liquid phase"]],
  ["gas", "neutral", "phrase", ["gas phase", "gaseous state"]],
  ["plasma", "neutral", "phrase", ["plasma state", "ionized plasma"]],
  ["melting", "neutral", "noun", ["melting", "fusion transition"]],
  ["freezing", "neutral", "noun", ["freezing", "solidification"]],
  ["evaporation", "neutral", "noun", ["evaporation", "vaporization"]],
  ["condensation", "neutral", "noun", ["condensation", "vapor condensation"]],
  ["sublimation", "neutral", "noun", ["sublimation"]],
  ["deposition", "neutral", "noun", ["phase deposition", "desublimation"]],
  ["electric_charge", "neutral", "phrase", ["electric charge", "electrical charge", "charge"]],
  ["voltage", "neutral", "noun", ["voltage", "electric potential"]],
  ["electric_current", "neutral", "phrase", ["electric current", "amperage"]],
  ["electrical_resistance", "neutral", "phrase", ["electrical resistance", "ohmic resistance"]],
  ["capacitance", "neutral", "noun", ["capacitance", "farad capacitance"]],
  ["magnetic_field", "neutral", "phrase", ["magnetic field", "flux density"]],
  ["frequency", "neutral", "noun", ["frequency", "oscillation rate"]],
  ["wavelength", "neutral", "noun", ["wavelength", "wave period"]],
  ["amplitude", "neutral", "noun", ["amplitude", "wave amplitude"]],
  ["signal_to_noise_ratio", "neutral", "phrase", ["signal to noise ratio", "snr"]],
  ["attenuation", "negative", "noun", ["attenuation", "signal loss"]],
  ["conductor", "neutral", "noun", ["electrical conductor", "conductor"]],
  ["insulator", "neutral", "noun", ["electrical insulator", "insulator"]],
  ["semiconductor", "neutral", "noun", ["semiconductor"]],

  // Chemistry & hazards
  ["metal", "neutral", "noun", ["metallic element", "metal"]],
  ["nonmetal", "neutral", "noun", ["nonmetal", "nonmetallic element"]],
  ["metalloid", "neutral", "noun", ["metalloid", "semimetal"]],
  ["noble_gas", "neutral", "phrase", ["noble gas", "inert gas"]],
  ["acid", "neutral", "noun", ["acidic solution", "acid"]],
  ["neutral_solution", "neutral", "phrase", ["neutral solution", "neutral ph"]],
  ["base_alkali", "neutral", "phrase", ["alkaline base", "alkali solution", "base"]],
  ["ph_scale", "neutral", "phrase", ["ph scale", "ph level", "acidity level"]],
  ["concentration", "neutral", "noun", ["concentration", "solution concentration"]],
  ["molarity", "neutral", "noun", ["molarity", "molar concentration"]],
  ["solubility", "neutral", "noun", ["solubility"]],
  ["catalyst", "neutral", "noun", ["catalyst", "reaction catalyst"]],
  ["oxidation", "neutral", "noun", ["oxidation"]],
  ["reduction", "neutral", "noun", ["chemical reduction"]],
  ["exothermic", "neutral", "adjective", ["exothermic", "heat releasing"]],
  ["endothermic", "neutral", "adjective", ["endothermic", "heat absorbing"]],
  ["flammable", "negative", "adjective", ["flammable", "combustible", "ignitable"]],
  ["oxidizer", "negative", "noun", ["oxidizer", "oxidizing agent"]],
  ["corrosive", "negative", "adjective", ["corrosive", "caustic hazard"]],
  ["toxic", "negative", "adjective", ["toxic", "poisonous hazard"]],
  ["compressed_gas", "negative", "phrase", ["compressed gas", "pressurized gas"]],
  ["explosive", "negative", "adjective", ["explosive", "detonation hazard"]],
  ["biohazard", "negative", "noun", ["biohazard", "biological hazard"]],
  ["radioactive", "negative", "adjective", ["radioactive", "ionizing radiation"]],
  ["environmental_hazard", "negative", "phrase", ["environmental hazard", "ecotoxic"]],
  ["water", "neutral", "noun", ["water", "h2o"]],
  ["oxygen_gas", "neutral", "phrase", ["oxygen gas", "dioxygen"]],
  ["nitrogen_gas", "neutral", "phrase", ["nitrogen gas", "dinitrogen"]],
  ["carbon_dioxide", "neutral", "phrase", ["carbon dioxide", "co2"]],
  ["hydrogen_gas", "neutral", "phrase", ["hydrogen gas", "dihydrogen"]],
  ["methane", "neutral", "noun", ["methane", "ch4"]],
  ["ammonia", "neutral", "noun", ["ammonia", "nh3"]],
  ["ethanol", "neutral", "noun", ["ethanol", "ethyl alcohol"]],
  ["acetone", "neutral", "noun", ["acetone", "propanone"]],
  ["sodium_chloride", "neutral", "phrase", ["sodium chloride", "table salt"]],
  ["hydrochloric_acid", "negative", "phrase", ["hydrochloric acid", "hcl"]],
  ["sulfuric_acid", "negative", "phrase", ["sulfuric acid", "h2so4"]],
  ["acetic_acid", "neutral", "phrase", ["acetic acid"]],
  ["sodium_hydroxide", "negative", "phrase", ["sodium hydroxide", "naoh", "caustic soda"]],
  ["sodium_bicarbonate", "neutral", "phrase", ["sodium bicarbonate", "baking soda"]],
  ["hydrogen_peroxide", "negative", "phrase", ["hydrogen peroxide", "h2o2"]],
  ["fire_hazard", "negative", "phrase", ["fire hazard", "ignition risk"]],
  ["chemical_ppe", "positive", "phrase", ["chemical ppe", "protective equipment"]],

  // Biology, telemetry, sensors & scientific method
  ["molecule", "neutral", "noun", ["molecule", "chemical molecule"]],
  ["organelle", "neutral", "noun", ["organelle", "cellular organelle"]],
  ["cell", "neutral", "phrase", ["biological cell", "living cell", "cell"]],
  ["tissue", "neutral", "noun", ["biological tissue", "tissue"]],
  ["organ", "neutral", "noun", ["biological organ", "organ"]],
  ["organism", "neutral", "noun", ["organism", "living organism"]],
  ["ecosystem", "neutral", "noun", ["ecosystem", "ecological system"]],
  ["ambient_temperature", "neutral", "phrase", ["ambient temperature", "room temperature"]],
  ["relative_humidity", "neutral", "phrase", ["relative humidity", "humidity level"]],
  ["barometric_pressure", "neutral", "phrase", ["barometric pressure", "atmospheric pressure"]],
  ["wind_speed", "neutral", "phrase", ["wind speed", "wind velocity"]],
  ["air_quality_index", "neutral", "phrase", ["air quality index", "aqi"]],
  ["sensor", "neutral", "noun", ["sensor", "telemetry sensor"]],
  ["actuator", "neutral", "noun", ["actuator", "control actuator"]],
  ["calibration", "positive", "noun", ["calibration", "sensor calibration"]],
  ["sensor_drift", "negative", "phrase", ["sensor drift", "calibration drift"]],
  ["measurement_error", "negative", "phrase", ["measurement error", "reading error"]],
  ["sampling_rate", "neutral", "phrase", ["sampling rate", "sample frequency"]],
  ["accurate_measurement", "positive", "phrase", ["accurate measurement", "calibrated reading"]],
  ["hypothesis", "neutral", "noun", ["hypothesis", "scientific hypothesis"]],
  ["prediction", "neutral", "noun", ["prediction", "experimental prediction"]],
  ["experiment", "neutral", "noun", ["experiment", "controlled experiment"]],
  ["control_group", "neutral", "phrase", ["control group", "baseline group"]],
  ["treatment_group", "neutral", "phrase", ["treatment group", "experimental group"]],
  ["independent_variable", "neutral", "phrase", ["independent variable", "manipulated variable"]],
  ["dependent_variable", "neutral", "phrase", ["dependent variable", "response variable"]],
  ["confounding_variable", "negative", "phrase", ["confounding variable", "confounder"]],
  ["reproducibility", "positive", "noun", ["reproducibility", "repeatable results"]],
  ["falsifiability", "neutral", "noun", ["falsifiability", "testable claim"]],
  ["statistically_significant", "positive", "phrase", ["statistically significant", "significant result"]]
];

export type ScienceOntologyOptions = {
  readonly layer?: KnowledgeLayer;
};

export type ScienceOntologyStats = {
  readonly conceptCount: number;
  readonly factCount: number;
  readonly constantCount: number;
  readonly elementCount: number;
  readonly disjointFacts: number;
  readonly lexiconEntries: number;
};

export type ScienceOntologyResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: ScienceOntologyStats;
};

function hasPolysemousSingleWord(forms: readonly string[]): boolean {
  return forms.some((form) => POLYSEMOUS_STEM_WORDS.has(form.trim().toLowerCase()));
}

function stripSingleCharForms(forms: readonly string[]): readonly string[] {
  return forms.filter((form) => form.trim().length >= 2);
}

/**
 * Deterministically builds the strictly permissive (`Apache-2.0` + `CC0-1.0` Public Domain)
 * domain-neutral L1 Science ontology: Physics & metrology, 20 exact NIST CODATA 2022 constants,
 * compact 118-element PubChem/IUPAC periodic table, practical chemical compounds & UN GHS hazards,
 * biology mereology, sensors/calibration, and scientific method.
 */
export function buildScienceOntology(options: ScienceOntologyOptions = {}): ScienceOntologyResult {
  const layer = options.layer ?? "l1_global";
  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactIds = new Set<string>();
  const concepts = new Set<string>();

  const pushFact = (
    id: string,
    predicate: string,
    values: readonly (string | number)[],
    source: string = SCIENCE_ONTOLOGY_SOURCE,
    license: string = SCIENCE_ONTOLOGY_LICENSE
  ): void => {
    if (seenFactIds.has(id)) return;
    seenFactIds.add(id);
    for (const val of values) {
      if (typeof val === "string") concepts.add(val);
    }
    rawFacts.push(
      knowledgeFactSchema.parse({
        id,
        predicate,
        args: values.map((value) => ({ kind: "literal", value })),
        layer,
        evidenceGrade: "promoted",
        source,
        license
      })
    );
  };

  for (const [child, parent] of IS_A_TAXONOMY) {
    pushFact(`l1.science.is_a.${child}.${parent}`, "is_a", [child, parent]);
  }

  let disjointFacts = 0;
  for (const group of MUTUALLY_DISJOINT_GROUPS) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const left = group[i];
        const right = group[j];
        if (left === undefined || right === undefined) continue;
        pushFact(`l1.science.disjoint_with.${left}.${right}`, "disjoint_with", [left, right]);
        disjointFacts += 1;
      }
    }
  }

  for (const [predicate, subject, object] of RELATIONAL_FACTS) {
    pushFact(`l1.science.${predicate}.${subject}.${object}`, predicate, [subject, object]);
  }

  for (const [name, value, unit] of NIST_CODATA_2022_CONSTANTS) {
    pushFact(`l1.codata.is_a.${name}.physical_constant`, "is_a", [name, "physical_constant"], NIST_CODATA_SOURCE, PUBLIC_DOMAIN_LICENSE);
    pushFact(`l1.codata.constant.${name}`, "physical_constant", [name, value, unit], NIST_CODATA_SOURCE, PUBLIC_DOMAIN_LICENSE);
  }

  for (const [z, symbol, name, category, state] of PERIODIC_TABLE_ELEMENTS) {
    pushFact(`l1.pubchem.is_a.${name}.chemical_element`, "is_a", [name, "chemical_element"], PUBCHEM_PERIODIC_SOURCE, PUBLIC_DOMAIN_LICENSE);
    pushFact(`l1.pubchem.is_a.${name}.${category}`, "is_a", [name, category], PUBCHEM_PERIODIC_SOURCE, PUBLIC_DOMAIN_LICENSE);
    pushFact(`l1.pubchem.symbol.${name}`, "element_symbol", [name, symbol], PUBCHEM_PERIODIC_SOURCE, PUBLIC_DOMAIN_LICENSE);
    pushFact(`l1.pubchem.atomic_number.${name}`, "atomic_number", [name, z], PUBCHEM_PERIODIC_SOURCE, PUBLIC_DOMAIN_LICENSE);
    pushFact(`l1.pubchem.standard_state.${name}`, "standard_state", [name, state], PUBCHEM_PERIODIC_SOURCE, PUBLIC_DOMAIN_LICENSE);
  }

  for (const [concept, polarity, partOfSpeech, surfaceForms, synonyms] of SCIENCE_LEXICON_SPECS) {
    const cleanSurfaceForms = stripSingleCharForms(surfaceForms);
    const cleanSynonyms = synonyms !== undefined ? stripSingleCharForms(synonyms) : [];
    if (cleanSurfaceForms.length === 0) continue;
    const allForms = [...cleanSurfaceForms, ...cleanSynonyms];
    const matchWeight = hasPolysemousSingleWord(allForms) ? 0.75 : 0.95;

    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id: `l1.science.lex.${concept}`,
        concept,
        surfaceForms: [...cleanSurfaceForms],
        polarity,
        partOfSpeech,
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight,
        ...(cleanSynonyms.length > 0 ? { synonyms: [...cleanSynonyms] } : {}),
        source: SCIENCE_ONTOLOGY_SOURCE,
        license: SCIENCE_ONTOLOGY_LICENSE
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
      constantCount: NIST_CODATA_2022_CONSTANTS.length,
      elementCount: PERIODIC_TABLE_ELEMENTS.length,
      disjointFacts,
      lexiconEntries: neutralLexicon.kept.length
    }
  };
}
