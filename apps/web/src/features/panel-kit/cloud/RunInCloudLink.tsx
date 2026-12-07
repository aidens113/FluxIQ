"use client";

import { LinkButton } from "../controls/LinkButton";
import type { ButtonSize, ButtonVariant } from "../../programs/components";
import { cloudRunHref } from "./cloud-run-href";
import { useCloudBrowsersAvailable } from "./use-cloud-browsers-available";

/** "Run in cloud" for one Flow. Renders nothing unless this server runs Flows on cloud browsers. */
export function RunInCloudLink(props: { projectId?: string | undefined; flowId?: string | undefined; variant?: ButtonVariant; size?: ButtonSize; label?: string; ariaLabel?: string }) {
  const available = useCloudBrowsersAvailable();
  if (!available) return null;
  return (
    <LinkButton href={cloudRunHref({ projectId: props.projectId, flowId: props.flowId })} variant={props.variant ?? "secondary"} size={props.size ?? "default"} {...(props.ariaLabel ? { ariaLabel: props.ariaLabel } : {})}>
      {props.label ?? "Run in cloud"}
    </LinkButton>
  );
}
