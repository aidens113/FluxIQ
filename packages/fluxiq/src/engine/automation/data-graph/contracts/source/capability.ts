declare const resultDataGraphSourceBrand: unique symbol;
/** Only a token recognized by the source factory's private WeakMap grants access. */
export type ResultDataGraphSourceCapability = Readonly<{ [resultDataGraphSourceBrand]: never }>;
