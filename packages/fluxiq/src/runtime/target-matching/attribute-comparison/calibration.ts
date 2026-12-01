/**
 * Every constant an identity comparison uses, carried over unchanged from the
 * downstream web scorer so that a web identity declaration reproduces its
 * decisions. Source: FluxIQWebExtension, domain fingerprint `matcher.ts`
 * (the web domain's calibrated scorer); each line number below is in that file.
 *
 * `absent` is what the field-based matcher in this directory charges when the
 * saved side has an attribute and the candidate lacks it. The environment node
 * identity engine instead scores such an attribute 0 while its weight still
 * counts toward the saved side's total (lead decision D1), so it never reads
 * `absent`.
 */
export const ENVIRONMENT_NODE_COMPARISON_CALIBRATION = {
  /** A similarity at or above this counts the attribute as matched. matcher.ts:66 */
  matchedAt: 0.78,
  text: {
    /** One normalized text containing the other. matcher.ts:277 */
    containment: 0.82,
    /** Below this overlap the text counts against. matcher.ts:186 */
    floor: 0.35,
    /** What a text below the floor scores. matcher.ts:186 */
    against: -0.55,
    /** At or above this the texts are reported as the same. matcher.ts:186 */
    exactAt: 0.92
  },
  exact: {
    /** A stable identifier that names a different node. matcher.ts:198 */
    contradicted: -0.8
  },
  loose: {
    /** A kind or role that differs. matcher.ts:215 */
    against: -0.35
  },
  path: {
    /** Below this overlap of path segments the path counts against. matcher.ts:225 */
    floor: 0.5,
    /** What a path below the floor scores. matcher.ts:225 */
    against: -0.3,
    /** What separates the segments of a structural path. matcher.ts:285 */
    separators: /[\s>/.[\]()=:]+/
  },
  set: {
    /** Below this overlap the lists count against. matcher.ts:244 */
    floor: 0.2,
    /** What an overlap below the floor scores. matcher.ts:244 */
    against: -0.1
  },
  bounds: {
    /** Share of the closeness taken from the distance between centres. matcher.ts:269 */
    distanceShare: 0.7,
    /** Share of the closeness taken from the ratio of the two areas. matcher.ts:269 */
    sizeShare: 0.3
  },
  absent: {
    /** matcher.ts:197 */
    exact: -0.1,
    /** matcher.ts:212 */
    loose: -0.25,
    /** matcher.ts:182 */
    text: -0.45,
    /** matcher.ts:221 */
    path: -0.25,
    /** matcher.ts:240 */
    set: -0.1,
    /** matcher.ts:251 */
    pairs: -0.2,
    /** matcher.ts:261 */
    bounds: -0.15
  }
} as const;
