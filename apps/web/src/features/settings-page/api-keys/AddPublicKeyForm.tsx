"use client";

import { Button, InlineNotice } from "../../panel-kit";
import { useId, useState, type FormEvent } from "react";
import { readPublicKeyText } from "./read-public-key-text";

/**
 * Adds a key the person made themselves (`npx fluxiq init` writes `~/.fluxiq/keys/owner.pub`). Only the public
 * half is accepted; private key text is refused here and never sent.
 */
export function AddPublicKeyForm(props: { onAdd(publicKey: string): Promise<string>; onCancel(): void }) {
  const fieldId = useId();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const read = readPublicKeyText(text);
    if (!read.ok) {
      setProblem(read.reason);
      return;
    }
    setPending(true);
    const failure = await props.onAdd(read.publicKey);
    setPending(false);
    setProblem(failure);
  }
  return (
    <form className="settings-replace" aria-label="Add a key you made" onSubmit={(event) => void submit(event)}>
      <label htmlFor={fieldId}>Public key</label>
      <textarea id={fieldId} className="settings-api-key-paste" rows={4} spellCheck={false} autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} />
      <p className="settings-muted">Paste the whole of <code>owner.pub</code> from <code>npx fluxiq init</code>, or any Ed25519 public key. Never paste the private half.</p>
      {problem ? <InlineNotice tone="error" message={problem} /> : null}
      <div className="settings-actions">
        <Button type="submit" variant="primary" disabled={pending}>{pending ? "Adding…" : "Add key"}</Button>
        <Button disabled={pending} onClick={props.onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
