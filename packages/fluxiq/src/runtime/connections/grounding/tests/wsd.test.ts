import { describe, expect, it } from "vitest";
import type { ConceptLexiconEntry, LexiconPartOfSpeech } from "@fluxiq/contracts/connections";
import { CORE_LEXICON_ENTRIES } from "../../global-model/index.ts";
import { matchLexicon } from "../index.ts";
import type { LexiconMatchContext } from "../index.ts";

function makeWordNetNoiseEntries(
  surfaceWord: string,
  definitions: readonly {
    readonly slug: string;
    readonly pos: LexiconPartOfSpeech;
    readonly synonyms: readonly string[];
  }[]
): ConceptLexiconEntry[] {
  return definitions.map((def, index) => ({
    id: `l1.wn.${surfaceWord}.${def.pos.slice(0, 1)}.${String(index + 1).padStart(2, "0")}`,
    concept: `wn_${surfaceWord}_${def.slug}`,
    surfaceForms: [surfaceWord],
    synonyms: [...def.synonyms],
    polarity: "neutral",
    partOfSpeech: def.pos,
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis",
    matchWeight: 1,
    source: "wordnet-3.1",
    license: "CC-BY-4.0"
  }));
}

function makeCuratedSense(input: {
  readonly id: string;
  readonly concept: string;
  readonly surfaceForms: readonly string[];
  readonly synonyms?: readonly string[];
  readonly pos: LexiconPartOfSpeech;
  readonly layer?: ConceptLexiconEntry["layer"];
  readonly evidenceGrade?: ConceptLexiconEntry["evidenceGrade"];
  readonly source?: string;
  readonly negatesConcepts?: readonly string[];
}): ConceptLexiconEntry {
  return {
    id: input.id,
    concept: input.concept,
    surfaceForms: [...input.surfaceForms],
    ...(input.synonyms !== undefined ? { synonyms: [...input.synonyms] } : {}),
    polarity: "positive",
    partOfSpeech: input.pos,
    layer: input.layer ?? "l1_global",
    evidenceGrade: input.evidenceGrade ?? "linguistic_hypothesis",
    matchWeight: 1,
    source: input.source ?? "oewn-curated",
    ...(input.negatesConcepts !== undefined ? { negatesConcepts: [...input.negatesConcepts] } : {})
  };
}

const POLYSEMOUS_WORDNET_BENCHMARK: readonly {
  readonly word: string;
  readonly intendedConcept: string;
  readonly curatedSenses: readonly ConceptLexiconEntry[];
  readonly wordnetNoise: readonly {
    readonly slug: string;
    readonly pos: LexiconPartOfSpeech;
    readonly synonyms: readonly string[];
  }[];
  readonly context: LexiconMatchContext;
}[] = [
  {
    word: "order",
    intendedConcept: "place_order",
    curatedSenses: [
      makeCuratedSense({
        id: "l1.lex.place_order",
        concept: "place_order",
        surfaceForms: ["order", "place order"],
        synonyms: ["purchase", "checkout", "buy"],
        pos: "verb"
      }),
      makeCuratedSense({
        id: "l1.lex.sort_order",
        concept: "sort_order",
        surfaceForms: ["order", "sort order"],
        synonyms: ["ascending", "descending", "rank"],
        pos: "noun"
      })
    ],
    wordnetNoise: [
      { slug: "monastic", pos: "noun", synonyms: ["monastery", "abbey", "brotherhood"] },
      { slug: "taxonomic", pos: "noun", synonyms: ["taxon", "biology", "phylum"] },
      { slug: "architectural", pos: "noun", synonyms: ["doric", "ionic", "column"] },
      { slug: "court_decree", pos: "noun", synonyms: ["decree", "edict", "mandate"] },
      { slug: "social_class", pos: "noun", synonyms: ["caste", "estates", "nobility"] },
      { slug: "military_award", pos: "noun", synonyms: ["medal", "knighthood", "decoration"] },
      { slug: "tidiness", pos: "noun", synonyms: ["neatness", "cleanliness", "tidy"] },
      { slug: "magnitude", pos: "noun", synonyms: ["exponent", "logarithm", "scale"] },
      { slug: "fraternity", pos: "noun", synonyms: ["lodge", "society", "guild"] },
      { slug: "liturgy", pos: "noun", synonyms: ["ritual", "ceremony", "worship"] },
      { slug: "grammar_syntax", pos: "noun", synonyms: ["wording", "clause", "syntax"] },
      { slug: "ordain_priest", pos: "verb", synonyms: ["consecrate", "ordain", "clergy"] },
      { slug: "command_troops", pos: "verb", synonyms: ["regiment", "platoon", "enjoin"] },
      { slug: "botanical_group", pos: "noun", synonyms: ["flora", "species", "botany"] },
      { slug: "public_peace", pos: "noun", synonyms: ["calm", "tranquility", "lawfulness"] },
      { slug: "polynomial_degree", pos: "noun", synonyms: ["degree", "algebra", "derivative"] }
    ],
    context: {
      role: "button",
      offeredActions: ["activate", "commit_order"],
      coOccurringConcepts: ["cart", "checkout", "purchase", "price"]
    }
  },
  {
    word: "tab",
    intendedConcept: "section_panel_switch",
    curatedSenses: [
      makeCuratedSense({
        id: "l1.lex.section_panel_switch",
        concept: "section_panel_switch",
        surfaceForms: ["tab", "section switch"],
        synonyms: ["panel", "section", "view switch"],
        pos: "noun"
      })
    ],
    wordnetNoise: [
      { slug: "bar_bill", pos: "noun", synonyms: ["check", "reckoning", "tavern"] },
      { slug: "guitar_tablature", pos: "noun", synonyms: ["fret", "chord", "guitar"] },
      { slug: "garment_flap", pos: "noun", synonyms: ["collar", "fabric", "seam"] },
      { slug: "beverage_ring", pos: "noun", synonyms: ["aluminum", "can", "pullring"] },
      { slug: "typewriter_stop", pos: "noun", synonyms: ["typewriter", "indent", "carriage"] },
      { slug: "aircraft_trim", pos: "noun", synonyms: ["aileron", "rudder", "wing"] },
      { slug: "folder_index", pos: "noun", synonyms: ["manila", "cabinet", "binder"] },
      { slug: "medicine_tablet", pos: "noun", synonyms: ["pill", "capsule", "dosage"] },
      { slug: "animal_ear_tag", pos: "noun", synonyms: ["livestock", "cattle", "ear"] },
      { slug: "surveillance_watch", pos: "noun", synonyms: ["tail", "shadow", "surveillance"] },
      { slug: "shoe_loop", pos: "noun", synonyms: ["boot", "heel", "leather"] },
      { slug: "tent_stake_loop", pos: "noun", synonyms: ["canvas", "tent", "camping"] },
      { slug: "solder_lug", pos: "noun", synonyms: ["wire", "terminal", "solder"] },
      { slug: "book_ribbon", pos: "noun", synonyms: ["bookmark", "spine", "cloth"] },
      { slug: "nicknaming", pos: "verb", synonyms: ["dub", "christen", "epithet"] }
    ],
    context: {
      role: "navigation",
      offeredActions: ["select_panel", "activate"],
      coOccurringConcepts: ["section", "panel", "view", "switch"]
    }
  },
  {
    word: "charge",
    intendedConcept: "billing_charge",
    curatedSenses: [
      makeCuratedSense({
        id: "l1.lex.billing_charge",
        concept: "billing_charge",
        surfaceForms: ["charge", "service charge"],
        synonyms: ["fee", "payment", "invoice", "cost"],
        pos: "noun"
      }),
      makeCuratedSense({
        id: "l1.lex.battery_charge",
        concept: "battery_charge",
        surfaceForms: ["charge", "battery charge"],
        synonyms: ["battery", "voltage", "power"],
        pos: "noun"
      })
    ],
    wordnetNoise: [
      { slug: "criminal_indictment", pos: "noun", synonyms: ["indictment", "felony", "prosecution"] },
      { slug: "cavalry_rush", pos: "verb", synonyms: ["cavalry", "stampede", "assault"] },
      { slug: "heraldic_emblem", pos: "noun", synonyms: ["shield", "crest", "heraldry"] },
      { slug: "explosive_powder", pos: "noun", synonyms: ["gunpowder", "detonator", "blast"] },
      { slug: "custody_ward", pos: "noun", synonyms: ["ward", "guardian", "foster"] },
      { slug: "jury_instruction", pos: "noun", synonyms: ["judge", "jury", "verdict"] },
      { slug: "basketball_foul", pos: "noun", synonyms: ["foul", "referee", "dribble"] },
      { slug: "furnace_load", pos: "noun", synonyms: ["smelter", "ore", "furnace"] },
      { slug: "exhortation", pos: "noun", synonyms: ["sermon", "admonition", "homily"] },
      { slug: "thrill_excitement", pos: "noun", synonyms: ["adrenaline", "kick", "thrill"] },
      { slug: "accuse_verb", pos: "verb", synonyms: ["blame", "impeach", "allege"] },
      { slug: "saturate_gas", pos: "verb", synonyms: ["carbonate", "infuse", "pressurize"] },
      { slug: "aim_weapon", pos: "verb", synonyms: ["lance", "bayonet", "level"] },
      { slug: "entrust_duty", pos: "verb", synonyms: ["commission", "entrust", "bequeath"] },
      { slug: "heraldry_place", pos: "verb", synonyms: ["blazon", "escutcheon", "coat"] }
    ],
    context: {
      role: "metric",
      coOccurringConcepts: ["invoice", "payment", "fee", "price"]
    }
  },
  {
    word: "close",
    intendedConcept: "close_dialog",
    curatedSenses: [
      makeCuratedSense({
        id: "l1.lex.close_dialog",
        concept: "close_dialog",
        surfaceForms: ["close", "close dialog"],
        synonyms: ["dismiss", "cancel", "exit"],
        pos: "verb"
      })
    ],
    wordnetNoise: [
      { slug: "near_distance", pos: "adjective", synonyms: ["nearby", "adjacent", "proximate"] },
      { slug: "stuffy_air", pos: "adjective", synonyms: ["airless", "muggy", "stifling"] },
      { slug: "intimate_bond", pos: "adjective", synonyms: ["dear", "devoted", "familial"] },
      { slug: "stingy_miser", pos: "adjective", synonyms: ["stingy", "frugal", "miserly"] },
      { slug: "even_contest", pos: "adjective", synonyms: ["neck", "narrow", "tight"] },
      { slug: "alley_courtyard", pos: "noun", synonyms: ["alleyway", "cathedral", "courtyard"] },
      { slug: "musical_finale", pos: "noun", synonyms: ["cadence", "finale", "coda"] },
      { slug: "market_end", pos: "noun", synonyms: ["bell", "trading", "settlement"] },
      { slug: "dense_weave", pos: "adjective", synonyms: ["compact", "tight", "woven"] },
      { slug: "short_haircut", pos: "adjective", synonyms: ["cropped", "shorn", "buzz"] },
      { slug: "secretive", pos: "adjective", synonyms: ["reticent", "guarded", "taciturn"] },
      { slug: "seal_wound", pos: "verb", synonyms: ["suture", "heal", "knit"] },
      { slug: "enclose_fence", pos: "verb", synonyms: ["hedge", "paddock", "fence"] },
      { slug: "narrow_gap", pos: "verb", synonyms: ["overtake", "converge", "bridge"] },
      { slug: "faithful_copy", pos: "adjective", synonyms: ["literal", "faithful", "verbatim"] }
    ],
    context: {
      role: "button",
      offeredActions: ["activate", "dismiss"],
      coOccurringConcepts: ["dialog", "modal", "dismiss", "cancel"]
    }
  },
  {
    word: "save",
    intendedConcept: "save_changes",
    curatedSenses: [
      makeCuratedSense({
        id: "l1.lex.save_changes",
        concept: "save_changes",
        surfaceForms: ["save", "save changes"],
        synonyms: ["persist", "store", "commit draft"],
        pos: "verb"
      })
    ],
    wordnetNoise: [
      { slug: "rescue_life", pos: "verb", synonyms: ["rescue", "deliver", "extricate"] },
      { slug: "goalkeeper_block", pos: "noun", synonyms: ["goalkeeper", "goalie", "soccer"] },
      { slug: "baseball_closer", pos: "noun", synonyms: ["pitcher", "inning", "bullpen"] },
      { slug: "accumulate_money", pos: "verb", synonyms: ["hoard", "bank", "piggybank"] },
      { slug: "religious_salvation", pos: "verb", synonyms: ["redeem", "soul", "salvation"] },
      { slug: "economize_fuel", pos: "verb", synonyms: ["conserve", "ration", "skimp"] },
      { slug: "spare_trouble", pos: "verb", synonyms: ["spare", "relieve", "exempt"] },
      { slug: "except_preposition", pos: "adverb", synonyms: ["besides", "barring", "except"] },
      { slug: "salvage_wreck", pos: "verb", synonyms: ["salvage", "reclaim", "shipwreck"] },
      { slug: "preserve_food", pos: "verb", synonyms: ["pickle", "can", "cure"] },
      { slug: "reserve_seat", pos: "verb", synonyms: ["hold", "earmark", "setaside"] },
      { slug: "prevent_waste", pos: "verb", synonyms: ["husband", "stint", "frugal"] },
      { slug: "hockey_stop", pos: "noun", synonyms: ["puck", "rink", "netminder"] },
      { slug: "protect_honor", pos: "verb", synonyms: ["reputation", "dignity", "face"] },
      { slug: "card_game_trick", pos: "verb", synonyms: ["trump", "hand", "bridge"] }
    ],
    context: {
      role: "button",
      offeredActions: ["activate", "persist_changes"],
      coOccurringConcepts: ["draft", "form", "persist", "changes"]
    }
  },
  {
    word: "run",
    intendedConcept: "execute_workflow",
    curatedSenses: [
      makeCuratedSense({
        id: "l1.lex.execute_workflow",
        concept: "execute_workflow",
        surfaceForms: ["run", "run workflow"],
        synonyms: ["execute", "start job", "launch pipeline"],
        pos: "verb"
      })
    ],
    wordnetNoise: [
      { slug: "sprint_foot", pos: "verb", synonyms: ["jog", "sprint", "marathon"] },
      { slug: "baseball_score", pos: "noun", synonyms: ["homerun", "batter", "diamond"] },
      { slug: "stocking_snag", pos: "noun", synonyms: ["hosiery", "nylon", "ladder"] },
      { slug: "stream_creek", pos: "noun", synonyms: ["brook", "rivulet", "creek"] },
      { slug: "poultry_pen", pos: "noun", synonyms: ["chicken", "coop", "enclosure"] },
      { slug: "ski_slope", pos: "noun", synonyms: ["piste", "alpine", "slalom"] },
      { slug: "salmon_migration", pos: "noun", synonyms: ["salmon", "spawning", "river"] },
      { slug: "election_campaign", pos: "verb", synonyms: ["ballot", "senate", "campaign"] },
      { slug: "paint_drip", pos: "verb", synonyms: ["bleed", "smear", "dissolve"] },
      { slug: "winning_streak", pos: "noun", synonyms: ["streak", "casino", "luck"] },
      { slug: "theater_season", pos: "noun", synonyms: ["broadway", "matinee", "encore"] },
      { slug: "smuggle_goods", pos: "verb", synonyms: ["contraband", "smuggle", "bootleg"] },
      { slug: "melt_wax", pos: "verb", synonyms: ["liquefy", "candle", "wax"] },
      { slug: "bus_route", pos: "noun", synonyms: ["commuter", "depot", "timetable"] },
      { slug: "musical_scale", pos: "noun", synonyms: ["arpeggio", "octave", "roulade"] }
    ],
    context: {
      role: "button",
      offeredActions: ["activate", "execute"],
      coOccurringConcepts: ["workflow", "pipeline", "task", "execute"]
    }
  },
  {
    word: "back",
    intendedConcept: "navigate_back",
    curatedSenses: [
      makeCuratedSense({
        id: "l1.lex.navigate_back",
        concept: "navigate_back",
        surfaceForms: ["back", "go back"],
        synonyms: ["previous", "return", "navigate previous"],
        pos: "verb"
      })
    ],
    wordnetNoise: [
      { slug: "human_spine", pos: "noun", synonyms: ["vertebrae", "spine", "lumbar"] },
      { slug: "rear_surface", pos: "noun", synonyms: ["reverse", "verso", "hind"] },
      { slug: "chair_rest", pos: "noun", synonyms: ["backrest", "upholstery", "chair"] },
      { slug: "football_player", pos: "noun", synonyms: ["fullback", "halfback", "quarterback"] },
      { slug: "financial_sponsor", pos: "verb", synonyms: ["underwrite", "patron", "invest"] },
      { slug: "political_endorse", pos: "verb", synonyms: ["endorse", "second", "champion"] },
      { slug: "reverse_vehicle", pos: "verb", synonyms: ["driveway", "bumper", "reverse"] },
      { slug: "book_binding", pos: "noun", synonyms: ["hardcover", "spine", "dustjacket"] },
      { slug: "wind_shift", pos: "verb", synonyms: ["counterclockwise", "gale", "sail"] },
      { slug: "gambling_wager", pos: "verb", synonyms: ["bet", "wager", "horse"] },
      { slug: "fabric_lining", pos: "verb", synonyms: ["interfacing", "quilt", "lining"] },
      { slug: "remote_rural", pos: "adjective", synonyms: ["backwoods", "outlying", "hinterland"] },
      { slug: "overdue_debt", pos: "adjective", synonyms: ["arrears", "delinquent", "unpaid"] },
      { slug: "recoil_flinch", pos: "verb", synonyms: ["flinch", "recoil", "shrink"] },
      { slug: "keel_ship", pos: "noun", synonyms: ["hull", "keel", "vessel"] }
    ],
    context: {
      role: "navigation",
      offeredActions: ["activate", "navigate_previous"],
      coOccurringConcepts: ["previous", "history", "return", "navigate"]
    }
  }
];

describe("grounding/lexicon-match context-aware Word Sense Disambiguation (WSD)", () => {
  it("ranks the intended UI/workflow sense #1 and suppresses 15+ noisy WordNet synsets across all 7 polysemous words", () => {
    for (const scenario of POLYSEMOUS_WORDNET_BENCHMARK) {
      const noiseEntries = makeWordNetNoiseEntries(scenario.word, scenario.wordnetNoise);
      expect(noiseEntries.length).toBeGreaterThanOrEqual(15);

      // Place noisy dictionary entries BEFORE curated senses to verify ranking is independent of input order.
      const lexicon: ConceptLexiconEntry[] = [...noiseEntries, ...scenario.curatedSenses];
      const matches = matchLexicon(scenario.word, lexicon, scenario.context);

      expect(matches.length).toBeGreaterThan(0);
      expect(matches[0]?.concept).toBe(scenario.intendedConcept);
      expect(matches.some((m) => m.concept.startsWith("wn_"))).toBe(false);
    }
  });

  it("switches #1 sense dynamically when context changes on the exact same word", () => {
    const orderScenario = POLYSEMOUS_WORDNET_BENCHMARK.find((item) => item.word === "order")!;
    const orderLexicon: ConceptLexiconEntry[] = [
      ...makeWordNetNoiseEntries("order", orderScenario.wordnetNoise),
      ...orderScenario.curatedSenses
    ];

    const commerceMatches = matchLexicon("Order", orderLexicon, {
      role: "button",
      offeredActions: ["activate", "commit_order"],
      coOccurringConcepts: ["cart", "checkout", "purchase"]
    });
    expect(commerceMatches[0]?.concept).toBe("place_order");

    const sortMatches = matchLexicon("Order", orderLexicon, {
      role: "label",
      coOccurringConcepts: ["ascending", "descending", "rank", "sort"]
    });
    expect(sortMatches[0]?.concept).toBe("sort_order");

    const chargeScenario = POLYSEMOUS_WORDNET_BENCHMARK.find((item) => item.word === "charge")!;
    const chargeLexicon: ConceptLexiconEntry[] = [
      ...makeWordNetNoiseEntries("charge", chargeScenario.wordnetNoise),
      ...chargeScenario.curatedSenses
    ];

    const billingMatches = matchLexicon("Charge", chargeLexicon, {
      role: "metric",
      coOccurringConcepts: ["invoice", "payment", "fee"]
    });
    expect(billingMatches[0]?.concept).toBe("billing_charge");

    const batteryMatches = matchLexicon("Charge", chargeLexicon, {
      role: "status",
      coOccurringConcepts: ["battery", "voltage", "power"]
    });
    expect(batteryMatches[0]?.concept).toBe("battery_charge");
  });

  it("disambiguates purely among raw WordNet synsets using context alignment and suppresses unrelated glosses", () => {
    const chargeScenario = POLYSEMOUS_WORDNET_BENCHMARK.find((item) => item.word === "charge")!;
    const rawWordNetOnly = makeWordNetNoiseEntries("charge", chargeScenario.wordnetNoise);

    const legalMatches = matchLexicon("charge", rawWordNetOnly, {
      role: "heading",
      coOccurringConcepts: ["indictment", "felony", "prosecution"]
    });
    expect(legalMatches[0]?.concept).toBe("wn_charge_criminal_indictment");
    expect(legalMatches.length).toBeLessThanOrEqual(4);
    expect(legalMatches.some((m) => m.concept === "wn_charge_heraldic_emblem")).toBe(false);
  });

  it("enforces specificity (exact multi-word > single-word exact > synonym), layer precedence (L3 > L2.5 > L2 > L1), and evidence grade", () => {
    // 1. Specificity
    const specificityLexicon: ConceptLexiconEntry[] = [
      makeCuratedSense({
        id: "lex.synonym",
        concept: "synonym_sense",
        surfaceForms: ["purchase_primary"],
        synonyms: ["order"],
        pos: "verb"
      }),
      makeCuratedSense({
        id: "lex.single",
        concept: "single_word_sense",
        surfaceForms: ["order"],
        pos: "verb"
      }),
      makeCuratedSense({
        id: "lex.multiword",
        concept: "multi_word_sense",
        surfaceForms: ["order now"],
        pos: "phrase"
      })
    ];
    const multiMatches = matchLexicon("Order Now", specificityLexicon);
    expect(multiMatches[0]?.concept).toBe("multi_word_sense");

    const singleMatches = matchLexicon("Order", specificityLexicon);
    expect(singleMatches[0]?.concept).toBe("single_word_sense");
    expect(singleMatches[1]?.concept).toBe("synonym_sense");

    // 2. Layer precedence: L3 > L2.5 > L2 > L1
    const layerLexicon: ConceptLexiconEntry[] = [
      makeCuratedSense({ id: "l1.s", concept: "sense_l1", surfaceForms: ["save"], pos: "verb", layer: "l1_global" }),
      makeCuratedSense({ id: "l2.s", concept: "sense_l2", surfaceForms: ["save"], pos: "verb", layer: "l2_environment" }),
      makeCuratedSense({ id: "l25.s", concept: "sense_l25", surfaceForms: ["save"], pos: "verb", layer: "l2_5_workspace" }),
      makeCuratedSense({ id: "l3.s", concept: "sense_l3", surfaceForms: ["save"], pos: "verb", layer: "l3_task" })
    ];
    const layerMatches = matchLexicon("save", layerLexicon);
    expect(layerMatches.map((m) => m.concept)).toEqual([
      "sense_l3",
      "sense_l25",
      "sense_l2",
      "sense_l1"
    ]);

    // Preferred layer boost overrides default order when caller requests it
    const preferredMatches = matchLexicon("save", layerLexicon, {
      preferredLayers: ["l2_environment", "l1_global"]
    });
    expect(preferredMatches[0]?.concept).toBe("sense_l2");

    // 3. Evidence grade precedence
    const gradeLexicon: ConceptLexiconEntry[] = [
      makeCuratedSense({ id: "g.hyp", concept: "sense_hyp", surfaceForms: ["run"], pos: "verb", evidenceGrade: "linguistic_hypothesis" }),
      makeCuratedSense({ id: "g.val", concept: "sense_val", surfaceForms: ["run"], pos: "verb", evidenceGrade: "validated" }),
      makeCuratedSense({ id: "g.obs", concept: "sense_obs", surfaceForms: ["run"], pos: "verb", evidenceGrade: "observed_fact" }),
      makeCuratedSense({ id: "g.ref", concept: "sense_ref", surfaceForms: ["run"], pos: "verb", evidenceGrade: "refuted" })
    ];
    const gradeMatches = matchLexicon("run", gradeLexicon);
    expect(gradeMatches.map((m) => m.concept)).toEqual([
      "sense_obs",
      "sense_val",
      "sense_hyp",
      "sense_ref"
    ]);
  });

  it("caps polysemy per span via explicit maxSensesPerSpan while preserving negatesConcepts and determinism", () => {
    const runScenario = POLYSEMOUS_WORDNET_BENCHMARK.find((item) => item.word === "run")!;
    const rawWordNetOnly = makeWordNetNoiseEntries("run", runScenario.wordnetNoise);

    // Explicit maxSensesPerSpan caps polysemy deterministically
    const cappedThree = matchLexicon("run", rawWordNetOnly, { maxSensesPerSpan: 3 });
    expect(cappedThree).toHaveLength(3);

    const singleCap = matchLexicon("run", rawWordNetOnly, { maxSensesPerSpan: 1 });
    expect(singleCap).toHaveLength(1);
    expect(singleCap[0]).toEqual(cappedThree[0]);

    // Deterministic regardless of input array order
    const reversed = [...rawWordNetOnly].reverse();
    expect(matchLexicon("run", reversed, { maxSensesPerSpan: 3 })).toEqual(cappedThree);

    // Preserves negatesConcepts of the winning sense even under maxSensesPerSpan: 1
    const negatedLexicon: ConceptLexiconEntry[] = [
      makeCuratedSense({
        id: "l1.lex.closed_status",
        concept: "closed_status",
        surfaceForms: ["closed"],
        pos: "adjective",
        negatesConcepts: ["open_status"]
      }),
      ...makeWordNetNoiseEntries("closed", [
        { slug: "s1", pos: "adjective", synonyms: ["shut"] },
        { slug: "s2", pos: "adjective", synonyms: ["sealed"] },
        { slug: "s3", pos: "adjective", synonyms: ["blocked"] }
      ])
    ];
    const cappedNegated = matchLexicon("closed", negatedLexicon, { maxSensesPerSpan: 1 });
    expect(cappedNegated.map((m) => `${m.concept}:${m.polarity}`)).toEqual([
      "closed_status:positive",
      "open_status:negative"
    ]);
  });

  it("remains 100% backwards-compatible on CORE_LEXICON_ENTRIES when context is omitted", () => {
    expect(matchLexicon("Add to bag", CORE_LEXICON_ENTRIES)[0]).toMatchObject({
      concept: "add_to_cart",
      polarity: "positive",
      strength: 1,
      matchedPhrase: "add to bag",
      entryId: "l1.lex.add_to_cart"
    });
    expect(matchLexicon("Order Now", CORE_LEXICON_ENTRIES)[0]?.concept).toBe("add_to_cart");
    const soldOut = matchLexicon("Sold out", CORE_LEXICON_ENTRIES);
    expect(soldOut).toContainEqual(expect.objectContaining({ concept: "unavailable", polarity: "negative" }));
    expect(soldOut).toContainEqual(expect.objectContaining({ concept: "available", polarity: "negative" }));
  });
});
