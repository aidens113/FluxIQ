"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Field, InlineNotice, Modal, StatusChip } from "../../../../../features/panel-kit";
import { computeRequest, newOperationKey } from "./compute-request";
import { runComputeAction } from "./run-compute-action";
import type { CloudAccountRow } from "./types";

type Started = { cloudAccountId: string; externalId: string; templateUrl: string | null };
const POLL_MS = 5000;

/**
 * "Connect a cloud account". On AWS the person opens the one-click template (it carries the account's external
 * id), creates the role, and the panel keeps checking until it works. Outside AWS an access key can be pasted
 * instead: it goes to the server once, sealed there, and the box is emptied at once. It is never shown again.
 */
export function ConnectAccountModal(props: { onClose(): void; onChanged(): void }) {
  const [name, setName] = useState("");
  const [provider, setProvider] = useState("aws");
  const [method, setMethod] = useState<"role" | "access-key">("role");
  const [keyId, setKeyId] = useState("");
  const [secret, setSecret] = useState("");
  const [started, setStarted] = useState<Started | null>(null);
  const [account, setAccount] = useState<CloudAccountRow | null>(null);
  const [roleReference, setRoleReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [startKey] = useState(newOperationKey);
  const roleRef = useRef(roleReference);
  roleRef.current = roleReference;

  async function verify(accountId: string): Promise<CloudAccountRow | null> {
    let found: CloudAccountRow | null = null;
    const result = await runComputeAction(async () => {
      const answer = await computeRequest<{ account: CloudAccountRow }>("POST", `/cloud-accounts/${encodeURIComponent(accountId)}/verify`, { key: newOperationKey(), body: roleRef.current.trim() === "" ? {} : { roleReference: roleRef.current.trim() } });
      found = answer.account;
    });
    if (!result.ok) {
      setFailure(result.message);
      return null;
    }
    setAccount(found);
    if (found && (found as CloudAccountRow).status === "verified") props.onChanged();
    return found;
  }

  async function start() {
    setBusy(true);
    setFailure(null);
    let answer: Started | null = null;
    const body = { provider, name: name.trim(), method, ...(method === "access-key" ? { accessKey: { id: keyId.trim(), secret } } : {}) };
    const result = await runComputeAction(async () => { answer = await computeRequest<Started>("POST", "/cloud-accounts", { key: startKey, body }); });
    // The pasted secret has been sent: empty the box whatever the answer was.
    setSecret("");
    setBusy(false);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    props.onChanged();
    setStarted(answer);
    if (method === "access-key" && answer) await verify((answer as Started).cloudAccountId);
  }

  // The role is made by the person in their own cloud console; keep checking until it works.
  useEffect(() => {
    if (started === null || method !== "role" || account?.status === "verified") return undefined;
    const timer = setInterval(() => void verify(started.cloudAccountId), POLL_MS);
    return () => clearInterval(timer);
    // verify reads the latest role reference through a ref; the timer restarts only when the account changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, method, account?.status]);

  const ready = name.trim() !== "" && (method === "role" || (keyId.trim() !== "" && secret !== ""));
  return (
    <Modal title="Connect a cloud account" description="FluxIQ makes compute hosts in this account when your cloud browsers need room." onClose={props.onClose}>
      {started === null ? (
        <>
          <Field label="Name"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Production AWS" /></Field>
          <Field label="Cloud"><select value={provider} onChange={(event) => setProvider(event.target.value)}>
            <option value="aws">Amazon Web Services</option>
            <option value="gcp">Google Cloud</option>
            <option value="azure">Microsoft Azure</option>
          </select></Field>
          <Field label="How to connect"><select value={method} onChange={(event) => setMethod(event.target.value as "role" | "access-key")}>
            <option value="role">Create a role in my account (recommended)</option>
            <option value="access-key">Paste an access key (for installs outside that cloud)</option>
          </select></Field>
          {method === "access-key" ? (
            <>
              <InlineNotice tone="info" message="The key is sealed on the server and never shown again. Use a key that can only manage the machines FluxIQ makes." />
              <Field label="Access key id"><input autoComplete="off" value={keyId} onChange={(event) => setKeyId(event.target.value)} /></Field>
              <Field label="Secret access key"><input autoComplete="new-password" type="password" value={secret} onChange={(event) => setSecret(event.target.value)} /></Field>
            </>
          ) : null}
          {failure !== null ? <InlineNotice tone="error" message={failure} /> : null}
          <div className="modal-actions">
            <Button onClick={props.onClose}>Cancel</Button>
            <Button variant="primary" busy={busy} disabled={!ready} onClick={() => void start()}>{method === "role" ? "Continue" : "Connect"}</Button>
          </div>
        </>
      ) : (
        <>
          {method === "role" ? (
            <>
              <p>1. Open your cloud console to create the role. The form is filled in for you.</p>
              {started.templateUrl !== null
                ? <p><a className="button button-primary" href={started.templateUrl} target="_blank" rel="noopener noreferrer">Create the role in {provider === "aws" ? "AWS" : "your cloud"}</a></p>
                : <InlineNotice tone="warning" message="This server has no one-click template for that cloud yet. Ask the person who runs this server." />}
              <p>2. Come back here. This page checks every few seconds.</p>
              <Field label="Role identifier" hint="Only if the console shows one and this page does not find it by itself."><input value={roleReference} onChange={(event) => setRoleReference(event.target.value)} /></Field>
              <p><small>External id: {started.externalId}</small></p>
            </>
          ) : null}
          <p>{account === null ? <StatusChip tone="active" label="Checking" /> : account.status === "verified" ? <StatusChip tone="ok" label="Connected" /> : account.status === "failed" ? <StatusChip tone="danger" label="Not working yet" /> : <StatusChip tone="active" label="Checking" />}</p>
          {account?.status === "failed" && account.lastError ? <InlineNotice tone="error" message={account.lastError} /> : null}
          {failure !== null ? <InlineNotice tone="error" message={failure} /> : null}
          <div className="modal-actions">
            <Button disabled={busy} onClick={() => void verify(started.cloudAccountId)}>Check now</Button>
            <Button variant="primary" onClick={props.onClose}>{account?.status === "verified" ? "Done" : "Close"}</Button>
          </div>
        </>
      )}
    </Modal>
  );
}
