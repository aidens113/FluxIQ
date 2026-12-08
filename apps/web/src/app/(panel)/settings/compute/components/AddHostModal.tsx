"use client";

import { useState } from "react";
import { Button, ClipboardButton, Field, InlineNotice, Modal } from "../../../../../features/panel-kit";
import { computeRequest, newOperationKey } from "./compute-request";
import { formatMoment } from "./format";
import { runComputeAction } from "./run-compute-action";
import type { NewToken, PoolRow } from "./types";

/**
 * "Add a compute host": pick the pool, then the join command and the token, shown apart (the token is
 * never inside a command) and only once. Closing the dialog forgets the token.
 */
export function AddHostModal(props: { pools: PoolRow[]; onClose(): void; onChanged(): void }) {
  const enrolled = props.pools.filter((pool) => pool.kind === "enrolled");
  const [poolId, setPoolId] = useState(enrolled[0]?.poolId ?? "");
  const [uses, setUses] = useState("1");
  const [minutes, setMinutes] = useState("60");
  const [made, setMade] = useState<NewToken | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // One key for this form: pressing the button twice is one token, not two.
  const [key] = useState(newOperationKey);

  async function create() {
    setBusy(true);
    setFailure(null);
    let token: NewToken | null = null;
    const result = await runComputeAction(async () => {
      token = await computeRequest<NewToken>("POST", "/enrolment-tokens", { key, body: { poolId, uses: Number(uses), expiresInMinutes: Number(minutes) } });
    });
    setBusy(false);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    setMade(token);
    props.onChanged();
  }

  const valid = poolId !== "" && Number.isInteger(Number(uses)) && Number(uses) >= 1 && Number(uses) <= 1000 && Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 10080;
  return (
    <Modal title="Add a compute host" description="Any machine with Docker can join. It connects out to this panel, so it needs no open port." onClose={props.onClose}>
      {made === null ? (
        <>
          {enrolled.length === 0 ? <InlineNotice tone="warning" message="Make a pool of your own machines first, under Pools." /> : null}
          <Field label="Pool"><select value={poolId} onChange={(event) => setPoolId(event.target.value)}>
            {enrolled.map((pool) => <option key={pool.poolId} value={pool.poolId}>{pool.name}</option>)}
          </select></Field>
          <details>
            <summary>Advanced</summary>
            <Field label="Uses" hint="How many machines may join with this token. One is safest."><input inputMode="numeric" value={uses} onChange={(event) => setUses(event.target.value)} /></Field>
            <Field label="Expires after (minutes)" hint="Up to a week."><input inputMode="numeric" value={minutes} onChange={(event) => setMinutes(event.target.value)} /></Field>
          </details>
          {failure !== null ? <InlineNotice tone="error" message={failure} /> : null}
          <div className="modal-actions">
            <Button onClick={props.onClose}>Cancel</Button>
            <Button variant="primary" busy={busy} disabled={!valid} onClick={() => void create()}>Make a token</Button>
          </div>
        </>
      ) : (
        <>
          <InlineNotice tone="warning" title="Copy the token now" message="It is shown once. When you close this, it cannot be read again; make another token if you need one." />
          <h3>1. Run this on the machine</h3>
          <pre className="compute-command" aria-label="Join command">{made.command}</pre>
          <ClipboardButton value={made.command} label="Copy command" />
          <p>With Docker instead:</p>
          <pre className="compute-command" aria-label="Docker join command">{made.dockerCommand}</pre>
          <ClipboardButton value={made.dockerCommand} label="Copy Docker command" />
          <h3>2. Paste this when it asks for the token</h3>
          <pre className="compute-command" aria-label="Enrolment token">{made.token}</pre>
          <ClipboardButton value={made.token} label="Copy token" />
          <p>The token works for {made.usesLeft} machine{made.usesLeft === 1 ? "" : "s"} until {formatMoment(made.expiresAtMs)}.</p>
          <div className="modal-actions"><Button variant="primary" onClick={props.onClose}>Done</Button></div>
        </>
      )}
    </Modal>
  );
}
