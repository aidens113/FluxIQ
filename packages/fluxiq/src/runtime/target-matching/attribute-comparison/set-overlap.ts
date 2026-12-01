import { environmentNodeOverlapOfShared } from "./shared-overlap.ts";

/** Share of distinct items the two sets have in common (Jaccard index); 0 when either is empty. */
export function environmentNodeSetOverlap(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  let shared = 0;
  for (const item of smaller) if (larger.has(item)) shared += 1;
  return environmentNodeOverlapOfShared(shared, left.size, right.size);
}
