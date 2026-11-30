import { isPlainRecord } from "../is-plain-record.ts";
import type { AutomationStudioRecordJsonFormatting } from "./formatting.ts";
import { automationStudioRecordJsonOwnData as ownData } from "./own-data.ts";
import { automationStudioRecordJsonStringPiece as stringPiece } from "./string-piece.ts";

declare const positionBrand: unique symbol;

/** How the walker reads a container's members. */
export type AutomationStudioRecordJsonRead = "property" | "frozen-own-data";

export type AutomationStudioRecordJsonWalkOptions = {
  /** Sort object keys (by `formatting.compareKeys`, default code-unit order). */
  canonical?: boolean;
  /** Historical digest adapters; `legacyStable` and `compareKeys` need `read: "property"`. */
  formatting?: AutomationStudioRecordJsonFormatting;
  /**
   * `property` (default) reads members as ordinary property accesses, as JSON
   * encoding always has here. `frozen-own-data` reads own data descriptors only
   * and refuses accessors, non-plain prototypes and containers that are not frozen.
   */
  read?: AutomationStudioRecordJsonRead;
  /** Most string input units one fragment encodes; a longer string or key arrives in pieces. Default: whole. */
  leafUnits?: number;
};

/** Opaque, immutable point between two fragments; valid only for the same root value and options. */
export type AutomationStudioRecordJsonPosition = { readonly [positionBrand]: true };

/** Pull-based iterative JSON encoding that can stop between any two fragments and resume later. */
export type AutomationStudioRecordJsonWalker = {
  /** The next fragment, or undefined once the value is complete. */
  next(): string | undefined;
  /** Where the walker stands now; resuming from it yields exactly the fragments `next` would. */
  position(): AutomationStudioRecordJsonPosition;
};

type Frame = { readonly container: object; readonly array: boolean; readonly keys: readonly string[]; readonly length: number; readonly index: number; readonly parent: Frame | undefined };
type Todo =
  | { readonly t: "root" | "elem" | "key" | "sep" | "after" | "done" }
  | { readonly t: "str"; readonly text: string; readonly from: number; readonly key: boolean };
type Settings = { canonical: boolean; legacy: boolean; compareKeys: ((left: string, right: string) => number) | undefined; own: boolean; leafUnits: number };
type Held = { root: unknown; settings: Settings; frame: Frame | undefined; todo: Todo };

const positions = new WeakMap<object, Held>();
const TODO = { root: { t: "root" }, elem: { t: "elem" }, key: { t: "key" }, sep: { t: "sep" }, after: { t: "after" }, done: { t: "done" } } as const;
const SKIP = Symbol("array hole");

function settingsOf(options: AutomationStudioRecordJsonWalkOptions): Settings {
  const formatting = options.formatting ?? {};
  const own = (options.read ?? "property") === "frozen-own-data";
  if (options.read !== undefined && options.read !== "property" && options.read !== "frozen-own-data") throw new Error("records.invalid_walk_options");
  if (own && (formatting.legacyStable || formatting.compareKeys)) throw new Error("records.invalid_walk_options");
  const leafUnits = options.leafUnits ?? Number.POSITIVE_INFINITY;
  if (leafUnits !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(leafUnits) || leafUnits < 1)) throw new Error("records.invalid_walk_options");
  return { canonical: options.canonical === true, legacy: formatting.legacyStable === true, compareKeys: formatting.compareKeys, own, leafUnits };
}

function sameSettings(left: Settings, right: Settings): boolean {
  return left.canonical === right.canonical && left.legacy === right.legacy && left.compareKeys === right.compareKeys && left.own === right.own && left.leafUnits === right.leafUnits;
}

/**
 * The one iterative JSON traversal behind `automationStudioRecordJsonFragments`.
 * Memory is the open container chain, not every pending sibling, and positions
 * share that immutable chain, so stopping and resuming never re-encodes what was
 * already emitted. With the default options it yields exactly the fragments the
 * historical generator yielded.
 */
export function automationStudioRecordJsonWalker(value: unknown, options: AutomationStudioRecordJsonWalkOptions = {}, from?: AutomationStudioRecordJsonPosition): AutomationStudioRecordJsonWalker {
  const settings = settingsOf(options);
  let frame: Frame | undefined;
  let todo: Todo = TODO.root;
  const active = new WeakSet<object>();
  if (from !== undefined) {
    const held = positions.get(from as object);
    if (!held || held.root !== value || !sameSettings(held.settings, settings)) throw new Error("records.invalid_position");
    frame = held.frame;
    todo = held.todo;
    for (let open = frame; open; open = open.parent) active.add(open.container);
  }

  const piece = (text: string, start: number, key: boolean): string => {
    const cut = stringPiece(text, start, settings.leafUnits);
    const finished = cut.end === text.length;
    todo = finished ? (key ? TODO.elem : TODO.after) : { t: "str", text, from: cut.end, key };
    return finished && key ? cut.text + ":" : cut.text;
  };

  const child = (current: Frame): unknown => {
    const container = current.container;
    if (settings.own) return ownData.get(container, current.array ? current.index : current.keys[current.index]!);
    if (!current.array) return (container as Record<string, unknown>)[current.keys[current.index]!];
    const array = container as unknown[];
    if (settings.legacy) return current.index in array ? array[current.index] : SKIP;
    return Object.hasOwn(array, current.index) ? array[current.index] ?? null : null;
  };

  const visit = (current: unknown): string => {
    if (settings.legacy && (current === undefined || typeof current === "function" || typeof current === "symbol" || typeof current === "bigint" || typeof current === "number" && !Number.isFinite(current))) {
      todo = TODO.after;
      return JSON.stringify(current) ?? "null";
    }
    if (typeof current === "string" && current.length > settings.leafUnits) return piece(current, 0, false);
    if (current === null || typeof current === "string" || typeof current === "boolean" || typeof current === "number" && Number.isFinite(current)) {
      todo = TODO.after;
      return JSON.stringify(current);
    }
    if (!current || typeof current !== "object" || active.has(current) || !settings.legacy && !Array.isArray(current) && !isPlainRecord(current)) throw new Error("records.invalid_json");
    let keys: readonly string[] = [];
    let length: number;
    const array = Array.isArray(current);
    if (settings.own) {
      const opened = ownData.open(current, settings.canonical);
      if (opened.array) length = opened.length;
      else {
        keys = opened.keys;
        length = keys.length;
      }
    } else if (array) length = current.length;
    else {
      const listed = Object.keys(current).filter((key) => settings.legacy || (current as Record<string, unknown>)[key] !== undefined);
      if (settings.canonical) listed.sort(settings.compareKeys);
      keys = listed;
      length = listed.length;
    }
    active.add(current);
    frame = { container: current, array, keys, length, index: -1, parent: frame };
    todo = TODO.after;
    return array ? "[" : "{";
  };

  return {
    next(): string | undefined {
      for (;;) {
        switch (todo.t) {
          case "done":
            return undefined;
          case "root":
            return visit(value);
          case "str":
            return piece(todo.text, todo.from, todo.key);
          case "sep":
            todo = frame!.array ? TODO.elem : TODO.key;
            if (frame!.index > 0) return ",";
            continue;
          case "key": {
            const key = frame!.keys[frame!.index]!;
            if (key.length > settings.leafUnits) return piece(key, 0, true);
            todo = TODO.elem;
            return `${JSON.stringify(key)}:`;
          }
          case "elem": {
            const found = child(frame!);
            if (found === SKIP) {
              todo = TODO.after;
              continue;
            }
            return visit(found);
          }
          case "after": {
            if (!frame) {
              todo = TODO.done;
              continue;
            }
            if (frame.index + 1 < frame.length) {
              frame = { ...frame, index: frame.index + 1 };
              todo = TODO.sep;
              continue;
            }
            const closed = frame;
            active.delete(closed.container);
            frame = closed.parent;
            todo = TODO.after;
            return closed.array ? "]" : "}";
          }
        }
      }
    },
    position(): AutomationStudioRecordJsonPosition {
      const token = Object.freeze({}) as AutomationStudioRecordJsonPosition;
      positions.set(token, { root: value, settings, frame, todo });
      return token;
    }
  };
}
