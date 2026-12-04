import { describe, expect, it } from "vitest";
import { automationStudioRuntimeRunListingSql } from "../index.ts";

describe("automationStudioRuntimeRunListingSql", () => {
  it("lists every matching run in the order asked, ties by run id the same way", () => {
    const listing = automationStudioRuntimeRunListingSql({ sort: "updated", direction: "desc" });
    expect(listing.total).toBe("select count(*) as total from runtime_runs");
    expect(listing.rows).toBe("select * from runtime_runs order by updated_at_ms desc, run_id desc limit ? offset ?");
    expect(listing.params).toEqual([]);
  });

  it("filters by Flow, status and searched words, each as a parameter", () => {
    const listing = automationStudioRuntimeRunListingSql({ flowId: "flow.a", status: "succeeded", search: "check", sort: "started", direction: "asc" });
    expect(listing.total).toBe("select count(*) as total from runtime_runs where flow_id = ? and status = ? and (lower(run_id) like ? or lower(flow_id) like ?)");
    expect(listing.rows).toContain("order by coalesce(started_at_ms, queued_at_ms) asc, run_id asc limit ? offset ?");
    expect(listing.params).toEqual(["flow.a", "succeeded", "%check%", "%check%"]);
  });

  it("B-12: asked for one run of each Flow, counts Flows and takes the first run of each in the order asked", () => {
    const listing = automationStudioRuntimeRunListingSql({ status: "failed", sort: "updated", direction: "desc", onePerFlow: true });
    expect(listing.total).toBe("select count(distinct flow_id) as total from runtime_runs where status = ?");
    expect(listing.rows).toBe("select * from (select *, row_number() over (partition by flow_id order by updated_at_ms desc, run_id desc) as flow_position from runtime_runs where status = ?) where flow_position = 1 order by updated_at_ms desc, run_id desc limit ? offset ?");
    expect(listing.params).toEqual(["failed"]);
  });
});
