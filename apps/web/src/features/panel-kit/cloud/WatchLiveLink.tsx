"use client";

import type { ButtonSize, ButtonVariant } from "../../programs/components";
import { LinkButton } from "../controls/LinkButton";
import { cloudBrowserHref } from "./cloud-browser-href";

/** "Watch live": the cloud browser a run ran or is running on, in its live view. */
export function WatchLiveLink(props: { environmentId: string; variant?: ButtonVariant; size?: ButtonSize }) {
  return <LinkButton href={cloudBrowserHref(props.environmentId)} variant={props.variant ?? "secondary"} size={props.size ?? "default"}>Watch live</LinkButton>;
}
