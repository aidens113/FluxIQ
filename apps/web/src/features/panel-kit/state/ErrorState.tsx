"use client";

import type { ReactNode } from "react";
import { Button } from "../../programs/components";
import "../panel-kit.css";

/** Something could not be read or done: what failed, what to do, and a Retry when there is one. */
export function ErrorState(props: { title: string; message: string; onRetry?: () => void; action?: ReactNode }) {
  return (
    <div className="kit-state kit-error" role="alert">
      <strong>{props.title}</strong>
      <p>{props.message}</p>
      {props.onRetry || props.action ? (
        <div className="kit-state-actions">
          {props.onRetry ? <Button onClick={props.onRetry}>Try again</Button> : null}
          {props.action}
        </div>
      ) : null}
    </div>
  );
}
