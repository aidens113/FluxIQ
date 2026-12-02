"use client";

// Take control and return control for the run in progress, and whether it is working live or offline.
//
// While a person has the page, FluxIQ touches nothing; Return control hands it back and the run goes on from
// where it was. The state line is the run's own: Live while it works on the website, Offline while it checks
// itself against earlier recordings.

import React from "react";
import type { RunControlHandle } from "./useRunControl";

export function RunControlBar(props: { control: RunControlHandle; onOpenInstructions?(): void }) {
  const { control } = props;
  if (!control.available) return null;
  const holder = control.answer?.holder ?? "fluxiq";
  const progress = control.answer?.progress ?? null;
  return (
    <div aria-label="Run controls" className="automation-runtime-live-control" data-run-control-state={holder === "person" ? "held" : "running"} role="group">
      <div>
        <strong>{progress?.label ?? "Running"}</strong>
        <span>{progress?.detail ?? ""}</span>
        {control.error ? <><span role="alert">{control.error}</span>{props.onOpenInstructions ? <button className="button" onClick={props.onOpenInstructions} type="button">Open task Instructions</button> : null}</> : null}
      </div>
      {holder === "fluxiq" ? <button className="button" disabled={!control.canTakeOver} onClick={() => void control.takeOver()} type="button">Take control</button> : null}
      {holder === "person" ? <button className="button button-primary" disabled={control.busy} onClick={() => void control.handBack()} type="button">Return control to FluxIQ</button> : null}
    </div>
  );
}
