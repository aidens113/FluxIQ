"use client";

import { StatusChip } from "../../panel-kit";
import type { EngineStatus } from "../../panel-shell";
import type { Resource } from "../data";
import { HomeSection } from "./HomeSection";

export function HomeEngine(props: { engine: Resource<EngineStatus> }) {
  return (
    <HomeSection
      id="engine"
      title="Engine"
      resource={props.engine}
      errorTitle="Could not reach the engine"
      render={(status) => (
        <StatusChip
          tone={status.tone === "ok" ? "ok" : status.tone === "warn" ? "warn" : "neutral"}
          label={status.tone === "ok" ? "Running" : status.tone === "warn" ? "Not ready yet" : "Could not tell whether the engine is running"}
        />
      )}
    />
  );
}
