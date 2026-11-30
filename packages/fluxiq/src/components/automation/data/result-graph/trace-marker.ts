/** Identifies computed private data; it never claims a captured raw-source path. */
export type ResultDataGraphTraceMarker = { $dataGraph: { runId: string; graphDigest: string; sourceSnapshotId: string; nodeId: string; portId: string; path: string } };
