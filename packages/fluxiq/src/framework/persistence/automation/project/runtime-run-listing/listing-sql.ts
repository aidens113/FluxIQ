// The SQL of a listing of a project's runs (`runtime_runs`): which runs, in
// what order, and, when asked, only the run of each Flow that the order puts
// first, so a screen that shows every Flow with its newest run reads them in
// one query instead of one query for each Flow.

/** What a listing is filtered and ordered by. `flowId` and `status` are the table's own values; `search` is lower-cased. */
export type AutomationStudioRuntimeRunListing = {
  flowId?: string;
  status?: string;
  search?: string;
  sort: "updated" | "started" | "duration" | "actions" | "status";
  direction: "asc" | "desc";
  /** Of each Flow's matching runs, only the one the order puts first. */
  onePerFlow?: boolean;
};

const ORDER_BY = {
  updated: "updated_at_ms",
  started: "coalesce(started_at_ms, queued_at_ms)",
  duration: "coalesce(finished_at_ms, updated_at_ms) - coalesce(started_at_ms, queued_at_ms)",
  actions: "action_count",
  status: "status"
} as const;

/**
 * The two statements of a listing: `total` counts what matches (Flows, when
 * one run of each is asked for), and `rows` selects one page of whole rows,
 * taking the page size and the offset as its last two parameters after
 * `params`. Runs that tie in the order are ordered by their id, the same way,
 * so two pages never share a run.
 */
export function automationStudioRuntimeRunListingSql(listing: AutomationStudioRuntimeRunListing): { total: string; rows: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (listing.flowId) {
    clauses.push("flow_id = ?");
    params.push(listing.flowId);
  }
  if (listing.status) {
    clauses.push("status = ?");
    params.push(listing.status);
  }
  if (listing.search) {
    clauses.push("(lower(run_id) like ? or lower(flow_id) like ?)");
    params.push(`%${listing.search}%`, `%${listing.search}%`);
  }
  const where = clauses.length ? ` where ${clauses.join(" and ")}` : "";
  const order = `${ORDER_BY[listing.sort]} ${listing.direction}, run_id ${listing.direction}`;
  if (!listing.onePerFlow) {
    return {
      total: `select count(*) as total from runtime_runs${where}`,
      rows: `select * from runtime_runs${where} order by ${order} limit ? offset ?`,
      params
    };
  }
  return {
    total: `select count(distinct flow_id) as total from runtime_runs${where}`,
    rows: `select * from (select *, row_number() over (partition by flow_id order by ${order}) as flow_position from runtime_runs${where}) where flow_position = 1 order by ${order} limit ? offset ?`,
    params
  };
}
