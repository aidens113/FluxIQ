"use client";

// What a run asks of the person when it cannot go on without them: a permission, a sign-in, a check only they can pass.
// The run's own words are shown as they are; the buttons are the two answers a run understands.

import React from "react";
import { Modal } from "../../programs/shared-ui";
import type { PersonAsk } from "./use-person-ask";

export function PersonNeededModal(props: { ask: PersonAsk; busy?: boolean }) {
  const event = props.ask.pending;
  if (!event) return null;
  const permission = event.need === "confirm";
  return <Modal busy={props.busy ?? false} closeOnEscape title={permission ? "Confirm Flow action consequences" : "FluxIQ needs you"} onClose={() => props.ask.answer("declined")}><div className="automation-modal-form">
    <p className="automation-router-modal-intro">{event.reason}</p>
    <p>{permission ? "Nothing has been changed yet. Carrying on allows what is described above, and nothing else." : "Do what it asks in the website, then choose Done. Choose Not now to stop here."}</p>
    <div className="modal-actions"><button className="button" onClick={() => props.ask.answer("declined")} type="button">{permission ? "Cancel" : "Not now"}</button><button className="button button-primary" data-modal-submit onClick={() => props.ask.answer("done")} type="button">{permission ? "Allow and continue" : "Done"}</button></div>
  </div></Modal>;
}
