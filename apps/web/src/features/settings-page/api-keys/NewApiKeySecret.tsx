"use client";

import { useState } from "react";

/**
 * The one time a key made here is shown: its private half, a Copy button, a plain warning, and how a program uses
 * it. The secret lives only in the section's state until the person presses "I have saved it", and is never put
 * in a label, a title, the address, storage or a log.
 */
export function NewApiKeySecret(props: { keyId: string; secret: string; serverAddress: string; onDone(): void }) {
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(props.secret);
      setCopied("yes");
    } catch {
      // No clipboard (an older browser or a denied permission): the person selects the text instead.
      setCopied("no");
    }
  }
  return (
    <div className="settings-api-key-secret" role="group" aria-label={`New key ${props.keyId}`}>
      <p><strong>Your new key <code>{props.keyId}</code> is ready.</strong></p>
      <p className="settings-api-key-warning" role="note">Copy it now. This is the only time FluxIQ shows it: FluxIQ keeps only the public half, so it cannot show this again. If you lose it, revoke it and make a new one.</p>
      <div className="settings-api-key-value">
        <code>{props.secret}</code>
        <button type="button" className="button" onClick={() => void copy()} aria-label="Copy the new key">Copy</button>
      </div>
      {copied === "yes" ? <p role="status">Copied.</p> : null}
      {copied === "no" ? <p role="alert">Could not copy. Select the key and copy it yourself.</p> : null}
      <p className="settings-muted">
        Keep it where your program reads secrets, never in a web page or your code. Set it as <code>FLUXIQ_KEY</code>, then connect with <code>{`FluxIQ.connect({ url: "${props.serverAddress}" })`}</code>.
      </p>
      <div className="settings-actions">
        <button type="button" className="button primary" onClick={props.onDone}>I have saved it</button>
      </div>
    </div>
  );
}
