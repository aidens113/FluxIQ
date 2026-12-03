import { isEnvironmentNodeReference, type Environment, type EnvironmentNodeAttributeDeclaration } from "@fluxiq/contracts/environment-nodes";
import { environmentKeyName } from "./key-name.ts";
import { environmentValueWords } from "./value-words.ts";

/** One declared attribute's key as text may write it, and whether the model is shown it. */
export type EnvironmentKeyInText = { readonly pattern: RegExp; readonly hidden: boolean };

/**
 * What the projection of model text knows of one environment
 * (`environmentModelLens`): which attributes the model is shown, every declared
 * attribute's key as an object or text may spell it, and the words the
 * environment itself puts before the model.
 */
export type EnvironmentModelLens = {
  /**
   * The attributes whose values the model is shown, in the table's declared order. One that refers to another node is
   * not one of them: the model reads that node's id, and the value, a ref, is hidden.
   */
  readonly shown: readonly string[];
  /** Every declared attribute's key, as `environmentKeyName` reads it. */
  readonly declaredKeys: ReadonlySet<string>;
  /** The declared attributes' keys the model is not shown, as `environmentKeyName` reads them. */
  readonly hiddenKeys: ReadonlySet<string>;
  /** Where text writes a record's `attributes` key, in any case and quoting. */
  readonly recordKeyInText: RegExp;
  /** Where text writes each declared attribute's key, in any case and quoting. */
  readonly declaredKeysInText: readonly EnvironmentKeyInText[];
  /** The words the environment itself gives the model: its title and words, its actions, their descriptions and its guidance. */
  readonly ownWords: ReadonlySet<string>;
};

/** The names a record's attribute table goes by, as `environmentKeyName` reads a key. */
const RECORD_KEYS = ["attributes", "attrs"];

/** The lens of one environment, made once when its evidence runtime is. */
export function environmentModelLens(environment: Environment): EnvironmentModelLens {
  const entries = Object.entries(environment.attributes);
  const shown = entries.filter(([, declaration]) => valueShown(declaration)).map(([name]) => name);
  const hidden = entries.filter(([, declaration]) => !valueShown(declaration)).map(([name]) => name);
  const own: string[] = [environment.title, ...Object.values(environment.words).filter((word): word is string => typeof word === "string")];
  for (const [name, action] of Object.entries(environment.actions)) own.push(name, action.description);
  own.push(environment.guidance.instructions, ...(environment.guidance.examples ?? []));
  return {
    shown,
    declaredKeys: new Set(entries.map(([name]) => environmentKeyName(name))),
    hiddenKeys: new Set(hidden.map(environmentKeyName)),
    recordKeyInText: keyInText(RECORD_KEYS),
    declaredKeysInText: entries.map(([name]) => ({ pattern: keyInText([name]), hidden: hidden.includes(name) })),
    ownWords: new Set(own.flatMap(environmentValueWords))
  };
}

function valueShown(declaration: EnvironmentNodeAttributeDeclaration): boolean {
  return declaration.showToModel === true && !isEnvironmentNodeReference(declaration);
}

/**
 * Where text writes one of `names` as a key: quoted the same on both sides
 * (`"name"`, `'name'`, `\"name\"`, in any case) or bare after `{` or `,`, then
 * `:` or `=`. A name that only appears inside a value, such as `name: x` opening
 * a quoted value, is not a key.
 */
function keyInText(names: readonly string[]): RegExp {
  const alternatives = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
  return new RegExp(`(?:\\\\*(["'\`])(?:${alternatives})\\\\*\\1|[{,]\\s*(?:${alternatives}))\\s*[:=]`, "iu");
}
