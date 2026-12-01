/**
 * Every constant an identity comparison uses: calibrated defaults, chosen so
 * that the comparisons agree with the scorer Core's matcher used before the
 * comparisons were shared.
 *
 * `absent` is what the field-based matcher in this directory charges when the
 * saved side has an attribute and the candidate lacks it. The environment node
 * identity engine instead scores such an attribute 0 while its weight still
 * counts toward the saved side's total (lead decision D1), so it never reads
 * `absent`.
 */
export const ENVIRONMENT_NODE_COMPARISON_CALIBRATION = {
  /** A similarity at or above this counts the attribute as matched. */
  matchedAt: 0.78,
  text: {
    /** One normalized text containing the other. */
    containment: 0.82,
    /** Below this overlap the text counts against. */
    floor: 0.35,
    /** What a text below the floor scores. */
    against: -0.55,
    /** At or above this the texts are reported as the same. */
    exactAt: 0.92
  },
  exact: {
    /** A stable identifier that names a different node. */
    contradicted: -0.8
  },
  loose: {
    /** A kind or role that differs. */
    against: -0.35
  },
  path: {
    /** Below this overlap of path segments the path counts against. */
    floor: 0.5,
    /** What a path below the floor scores. */
    against: -0.3,
    /**
     * Characters that separate the segments of a structural path when an
     * attribute declares none of its own; whitespace always separates too.
     * Neutral on purpose: an environment whose paths use other punctuation
     * declares it on the attribute.
     */
    separators: "/."
  },
  set: {
    /** Below this overlap the lists count against. */
    floor: 0.2,
    /** What an overlap below the floor scores. */
    against: -0.1
  },
  bounds: {
    /** Share of the closeness taken from the distance between centres. */
    distanceShare: 0.7,
    /** Share of the closeness taken from the ratio of the two areas. */
    sizeShare: 0.3
  },
  absent: {
    /** An identifier the candidate lacks: charged far less than one that contradicts. */
    exact: -0.1,
    /** A kind or role the candidate lacks. */
    loose: -0.25,
    /** A text the candidate lacks. */
    text: -0.45,
    /** A path the candidate lacks. */
    path: -0.25,
    /** A list the candidate lacks. */
    set: -0.1,
    /** Pairs the candidate lacks. */
    pairs: -0.2,
    /** A box the candidate lacks. */
    bounds: -0.15
  }
} as const;
