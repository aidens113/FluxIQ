// How a key the model wrote is matched against a name Core knows.
//
// The model writes `Dataset Id`, `dataset_id`, `datasetID` or `dataset-id` and
// means one thing, so every comparison in this directory goes through
// `authoringKey`: lower case, letters and digits only. Nothing here decides
// what a key means; it only decides when two spellings are the same word.

/** A key or name reduced to the form two spellings share. */
export function authoringKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/gu, "");
}

/** A label reduced to the form two references to the same step share. */
export function authoringLabel(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/gu, " ");
}

/** A symbolic plan key built from words the model wrote, or `undefined` when it holds none. */
export function authoringSymbol(value: string): string | undefined {
  const symbol = value.toLowerCase().replace(/[^a-z0-9_-]+/gu, "-").replace(/^[-_]+|[-_]+$/gu, "").slice(0, 64);
  return /^[a-z]/u.test(symbol) ? symbol : undefined;
}

/** A dataset id built from words the model wrote: the record-set id syntax, or `undefined`. */
export function authoringDatasetId(value: string): string | undefined {
  const id = value.trim().replace(/\s+/gu, "-").replace(/[^A-Za-z0-9._:-]+/gu, "").slice(0, 200);
  return id && id !== "." && id !== ".." ? id : undefined;
}

/** A record field id built from a column name the model wrote, or `undefined`. */
export function authoringFieldId(value: string): string | undefined {
  const id = value.trim().replace(/\s+/gu, "_").replace(/[^A-Za-z0-9_-]+/gu, "").slice(0, 100);
  return id && !["__proto__", "constructor", "prototype"].includes(id) ? id : undefined;
}

/**
 * Whether a key the model wrote names a plan node field only Core derives
 * (t751): `resetWitness`, the stamp the one admission answers at submission
 * (`../plan/contracts.ts`). Such a key is refused as the unknown key it is and
 * never read as the nearest parameter a node declares, so no spelling of it
 * can reach a node.
 */
export function authoringCoreDerivedKey(value: string): boolean {
  return authoringKey(value) === "resetwitness";
}

/**
 * `candidates` made distinct, in order: a candidate already taken gets `-2`, `-3`, ... until the key is free, cut
 * from the candidate's end so the whole key stays a symbol (64 characters at most). Every written key survives as a
 * distinct key, and the numbering always reaches a free one.
 */
export function authoringUniqueKeys(candidates: string[]): string[] {
  const seen = new Set<string>();
  return candidates.map((candidate) => {
    let key = candidate;
    for (let number = 2; seen.has(key); number += 1) {
      const suffix = `-${number}`;
      key = `${candidate.slice(0, 64 - suffix.length)}${suffix}`;
    }
    seen.add(key);
    return key;
  });
}
