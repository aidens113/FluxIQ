"use client";

import { Button, InlineNotice } from "../../panel-kit";
import { useState } from "react";

/** Revoking a key asks once. Nothing is sent until the person presses Revoke key; Keep it sends nothing. */
export function RevokeApiKeyConfirm(props: { keyId: string; onRevoke(): Promise<string>; onCancel(): void }) {
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(false);
  async function press() {
    if (pending) return;
    setPending(true);
    const failure = await props.onRevoke();
    setPending(false);
    setProblem(failure);
  }
  return (
    <div className="settings-remove" role="group" aria-label={`Revoke ${props.keyId}`}>
      <p>Revoke the key <code>{props.keyId}</code>? Programs using it stop connecting at once, and the sessions it opened end. You cannot undo this; make a new key if you need one.</p>
      {problem ? <InlineNotice tone="error" message={problem} /> : null}
      <div className="settings-actions">
        <Button variant="danger" disabled={pending} onClick={() => void press()}>{pending ? "Revoking…" : "Revoke key"}</Button>
        <Button disabled={pending} onClick={props.onCancel}>Keep it</Button>
      </div>
    </div>
  );
}
