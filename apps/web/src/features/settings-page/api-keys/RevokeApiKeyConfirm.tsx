"use client";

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
      {problem ? <p role="alert" className="settings-problem">{problem}</p> : null}
      <div className="settings-actions">
        <button type="button" className="button danger" disabled={pending} onClick={() => void press()}>{pending ? "Revoking…" : "Revoke key"}</button>
        <button type="button" className="button" disabled={pending} onClick={props.onCancel}>Keep it</button>
      </div>
    </div>
  );
}
