/** The registry's schemas read as data: the parts of a zod schema's definition that settings use. This package has no zod of its own. */
export type SchemaNode = {
  readonly _def: {
    readonly typeName: string;
    /** A number's or text's checks, by kind (`min`, `max`, `int`, `regex`). */
    readonly checks?: readonly { readonly kind: string; readonly value?: number; readonly inclusive?: boolean; readonly regex?: RegExp }[];
    /** An enum's values. */
    readonly values?: readonly string[];
    /** A literal's value. */
    readonly value?: unknown;
    /** A list's item. */
    readonly type?: SchemaNode;
    readonly minLength?: { readonly value: number } | null;
    readonly maxLength?: { readonly value: number } | null;
    /** A map's value. */
    readonly valueType?: SchemaNode;
    /** An object's fields. */
    readonly shape?: () => Readonly<Record<string, SchemaNode>>;
    /** A union's members. */
    readonly options?: readonly SchemaNode[];
  };
};
