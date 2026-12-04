import type { EnvironmentDataRow } from "./row.ts";

/** One item the read's conditions turned down, whole, and which of them did. */
export type EnvironmentDataLeftOutRow = {
  row: EnvironmentDataRow;
  /** The places (from 0) of every condition that turned it down. */
  failed: readonly number[];
  /** Where the read met it, both counted from 1: the part of the list, and the item in that part. */
  position?: { part: number; item: number };
  /** What the client read on the item that places the person outside it: the control's words, and the name beside it. */
  marks?: readonly { kind: "outside"; said: string; entity?: string }[];
};
