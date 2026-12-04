"use client";

import { createSecretInputsForm, type SecretInputNeeded, type SecretInputsForm } from "@fluxiq/ui-components";
import "@fluxiq/ui-components/styles/secret-inputs.css";
import React, { useEffect, useRef } from "react";

/**
 * The shared secret-inputs form (`@fluxiq/ui-components`) mounted in a React page. React renders no field and holds no
 * value: the form's own elements do, until they are sent once, and they are emptied as the view leaves the page.
 */
export function SecretInputsView(props: { needed: readonly SecretInputNeeded[]; words: string; send(inputs: Record<string, unknown>): Promise<{ ok: true } | { ok: false; sentence: string }> }) {
  const host = useRef<HTMLDivElement>(null);
  const form = useRef<SecretInputsForm | null>(null);
  const send = useRef(props.send);
  send.current = props.send;
  useEffect(() => {
    const mount = host.current;
    if (!mount) return undefined;
    const made = createSecretInputsForm({ send: (inputs) => send.current(inputs) });
    form.current = made;
    mount.replaceChildren(made.element);
    return () => {
      made.clear();
      made.element.remove();
      form.current = null;
    };
  }, []);
  const asked = JSON.stringify(props.needed);
  useEffect(() => form.current?.show(props.needed, props.words), [asked, props.words]);
  return <div ref={host} />;
}
