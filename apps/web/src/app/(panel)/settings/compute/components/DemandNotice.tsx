"use client";

import { InlineNotice } from "../../../../../features/panel-kit";
import type { DemandRow } from "./types";

/** "Add 2 more compute hosts to run everything without waiting", once for each pool that has such a sentence. */
export function DemandNotice(props: { demand: DemandRow[] }) {
  const wanting = props.demand.filter((pool) => pool.message !== null);
  if (wanting.length === 0) return null;
  return (
    <>
      {wanting.map((pool) => <InlineNotice key={pool.poolId} tone="warning" title="More room is needed" message={pool.message ?? ""} />)}
    </>
  );
}
