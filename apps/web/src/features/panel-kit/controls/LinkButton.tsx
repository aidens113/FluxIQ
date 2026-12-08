"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { ButtonSize, ButtonVariant } from "../../programs/components";

/** A link that goes somewhere, styled as a button: same variants and sizes as `Button`. */
export function LinkButton(props: { href: string; children: ReactNode; variant?: ButtonVariant; size?: ButtonSize; className?: string; ariaLabel?: string }) {
  const classes = ["button", `button-${props.variant ?? "secondary"}`, props.size === "compact" ? "compact" : "", props.className ?? ""].filter(Boolean).join(" ");
  return <Link className={classes} href={props.href} {...(props.ariaLabel ? { "aria-label": props.ariaLabel } : {})}>{props.children}</Link>;
}
