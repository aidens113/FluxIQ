"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AddPublicKeyForm } from "./AddPublicKeyForm";
import { ApiKeyList } from "./ApiKeyList";
import { createPanelApiKeysApi, type ApiKeyRow, type ApiKeysApi } from "./api";
import { makeApiKeyPair, type ApiKeyPair } from "./make-api-key-pair";
import { NewApiKeySecret } from "./NewApiKeySecret";
import { RevokeApiKeyConfirm } from "./RevokeApiKeyConfirm";
import "./section.css";

type Listing = { status: "loading" } | { status: "unavailable"; error: string; forbidden: boolean } | { status: "ready"; keys: ApiKeyRow[] };

const when = (ms: number) => new Date(ms).toLocaleString();
const NO_ED25519 = "This browser cannot make a key. Run npx fluxiq init on your computer, then add the public half it makes here.";
const NOT_MADE = "This browser could not make a key just now. Try again, or run npx fluxiq init on your computer and add the public half it makes here.";

/**
 * Settings > API keys (`#api-keys`): the FluxIQ keys a program uses to connect with the SDK, as the signed-in
 * person. Lists them, makes one (the private half is shown once, here, and only the public half is sent), adds
 * one the person made with `fluxiq init`, and revokes one after a confirmation. Every call goes through
 * `/api/keys`, whose IAM decides it. `api` and `makePair` are for tests.
 */
export function ApiKeysSection(props: { api?: ApiKeysApi | undefined; makePair?: (() => Promise<ApiKeyPair | null>) | undefined }) {
  const fallback = useMemo(() => createPanelApiKeysApi(), []);
  const api = props.api ?? fallback;
  const makePair = props.makePair ?? makeApiKeyPair;
  const [listing, setListing] = useState<Listing>({ status: "loading" });
  const [fresh, setFresh] = useState<{ keyId: string; secret: string } | null>(null);
  const [revoking, setRevoking] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");

  const reload = useCallback(async () => {
    const read = await api.list();
    setListing(read.ok ? { status: "ready", keys: read.keys } : { status: "unavailable", error: read.error, forbidden: read.forbidden });
  }, [api]);
  useEffect(() => {
    let live = true;
    void api.list().then((read) => {
      if (live) setListing(read.ok ? { status: "ready", keys: read.keys } : { status: "unavailable", error: read.error, forbidden: read.forbidden });
    });
    return () => {
      live = false;
    };
  }, [api]);

  function begin() {
    setStatus("");
    setProblem("");
    setRevoking("");
  }
  async function makeKey() {
    begin();
    setFresh(null);
    setAdding(false);
    setBusy(true);
    let pair: ApiKeyPair | null;
    try {
      pair = await makePair();
    } catch {
      // Web Crypto failed for a reason other than missing Ed25519; nothing was made or sent.
      setBusy(false);
      setProblem(NOT_MADE);
      return;
    }
    if (!pair) {
      setBusy(false);
      setProblem(NO_ED25519);
      setAdding(true);
      return;
    }
    const added = await api.register(pair.publicKey);
    setBusy(false);
    // A pair whose public half was not registered is useless, so its private half is dropped unseen.
    if (!added.ok) {
      setProblem(added.error);
      return;
    }
    setFresh({ keyId: added.keyId, secret: pair.secret });
    await reload();
  }
  async function addPublicKey(publicKey: string): Promise<string> {
    const added = await api.register(publicKey);
    if (!added.ok) return added.error;
    setAdding(false);
    setStatus(`Added ${added.keyId}.`);
    await reload();
    return "";
  }
  async function revoke(keyId: string): Promise<string> {
    const done = await api.revoke(keyId);
    if (!done.ok) return done.error;
    setRevoking("");
    if (fresh?.keyId === keyId) setFresh(null);
    setStatus(`Revoked ${keyId}.`);
    await reload();
    return "";
  }
  function startRevoking(keyId: string) {
    begin();
    setRevoking(keyId);
  }
  function startAdding() {
    begin();
    setAdding(true);
  }
  function retry() {
    setListing({ status: "loading" });
    void reload();
  }

  const usable = listing.status === "ready";
  const revokeTarget = usable ? listing.keys.find((key) => key.keyId === revoking && key.revokedAtMs === null) : undefined;
  return (
    <section id="api-keys" aria-labelledby="settings-api-keys">
      <h2 id="settings-api-keys">API keys</h2>
      <p>An API key lets a program you write connect to this FluxIQ with the SDK. The key acts as you, with what your role allows in this workspace, until you revoke it. Only you see your keys.</p>
      <div className="settings-keybox">
        {fresh ? <NewApiKeySecret keyId={fresh.keyId} secret={fresh.secret} serverAddress={typeof window === "undefined" ? "" : window.location.origin} onDone={() => setFresh(null)} /> : null}
        {listing.status === "loading" ? <p role="status">Loading your API keys…</p> : null}
        {listing.status === "unavailable" ? (
          <p role="status">
            {listing.error}{" "}
            {listing.forbidden ? null : <button type="button" className="button" onClick={retry}>Try again</button>}
          </p>
        ) : null}
        {usable ? <ApiKeyList keys={listing.keys} busy={busy} when={when} onRevoke={startRevoking} /> : null}
        {revokeTarget ? <RevokeApiKeyConfirm key={revokeTarget.keyId} keyId={revokeTarget.keyId} onRevoke={() => revoke(revokeTarget.keyId)} onCancel={() => setRevoking("")} /> : null}
        {usable && adding ? <AddPublicKeyForm onAdd={addPublicKey} onCancel={() => setAdding(false)} /> : null}
        {usable ? (
          <div className="settings-actions settings-api-keys-actions">
            <button type="button" className="button primary" disabled={busy} onClick={() => void makeKey()}>{busy ? "Making a key…" : "Make a key"}</button>
            {adding ? null : <button type="button" className="button" disabled={busy} onClick={startAdding}>Add a key you made</button>}
          </div>
        ) : null}
      </div>
      {problem ? <p role="alert" className="settings-problem">{problem}</p> : null}
      <p role="status" className="settings-saved">{status}</p>
    </section>
  );
}
