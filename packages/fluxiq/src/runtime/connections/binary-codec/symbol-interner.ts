/** Mutable string-to-integer symbol table used while encoding binary records or packs. */
export interface BinarySymbolInterner {
  intern(value: string): number;
  lookup(value: string): number | undefined;
  symbols(): readonly string[];
  readonly size: number;
}

/** Read-only integer-to-string symbol table used while decoding binary records or packs. */
export interface BinarySymbolTable {
  resolve(id: number): string;
  readonly size: number;
}

/** Creates an in-memory symbol interner assigning sequential 0-based integer IDs to unique strings. */
export function createSymbolInterner(initialSymbols?: readonly string[]): BinarySymbolInterner {
  const textToId = new Map<string, number>();
  const idToText: string[] = [];

  if (initialSymbols !== undefined) {
    for (const symbol of initialSymbols) {
      if (!textToId.has(symbol)) {
        const nextId = idToText.length;
        textToId.set(symbol, nextId);
        idToText.push(symbol);
      }
    }
  }

  return {
    intern(value: string): number {
      const existing = textToId.get(value);
      if (existing !== undefined) {
        return existing;
      }
      const nextId = idToText.length;
      textToId.set(value, nextId);
      idToText.push(value);
      return nextId;
    },
    lookup(value: string): number | undefined {
      return textToId.get(value);
    },
    symbols(): readonly string[] {
      return idToText;
    },
    get size(): number {
      return idToText.length;
    }
  };
}

/** Creates a read-only symbol lookup table from an ordered array of interned strings. */
export function createSymbolTable(symbols: readonly string[]): BinarySymbolTable {
  return {
    resolve(id: number): string {
      const value = symbols[id];
      if (value === undefined) {
        throw new Error(`binary_codec.unknown_symbol_id:${String(id)}`);
      }
      return value;
    },
    get size(): number {
      return symbols.length;
    }
  };
}
