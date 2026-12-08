"use client";

import "@fluxiq/ui-components/styles/chat.css";
import { createHumannessControl } from "@fluxiq/ui-components";
import { useEffect, useRef } from "react";
import { InlineNotice, PageSection, SkeletonRows } from "../../panel-kit";
import type { SettingsPort } from "../model";
import { saveStartingHumanness } from "./my-preferences";
import { useStartingHumanness } from "./use-starting-humanness";

/**
 * The person's own starting humanness: what a task or Flow with no level of its own uses.
 * The shared control saves it itself (`commit`); clearing sets none (null), which runs at 0.
 */
export function StartingHumannessSection(props: { port: SettingsPort }) {
  const starting = useStartingHumanness(props.port);
  return (
    <PageSection title="Starting humanness" description="The level a task or Flow uses when it has none of its own. 0 is fastest, with no added waits; higher looks more like a person.">
      {starting.status === "loading" ? <SkeletonRows label="Loading your starting humanness" rows={1} /> : null}
      {starting.status === "unavailable" ? <InlineNotice tone="info" message="Your starting humanness is not available right now." /> : null}
      {starting.status === "ready" ? <StartingControl port={props.port} value={starting.value} /> : null}
    </PageSection>
  );
}

function StartingControl(props: { port: SettingsPort; value: number | null }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const port = useRef(props.port);
  port.current = props.port;
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const control = createHumannessControl({
      level: props.value === null ? { starting: 0 } : { own: props.value, starting: 0 },
      // The section already says "Starting humanness"; the slider names what it sets, so the title is not said twice.
      label: "Level",
      settleMs: 300,
      commit: async (humanness) => {
        const failure = await saveStartingHumanness(port.current, humanness);
        return failure ? { ok: false, sentence: failure } : { ok: true, value: humanness === null ? {} : { humanness } };
      }
    });
    host.append(control.element);
    return () => {
      control.dispose();
      control.element.remove();
    };
    // Mounted once with the value read; the control holds what it saves after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={hostRef} />;
}
