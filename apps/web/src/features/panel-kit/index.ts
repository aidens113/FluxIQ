"use client";

// The panel's one page kit: every panel page is built from these pieces, so all pages
// look and behave alike. Usage note: Core docs/architecture/panel-kit.md. Import from
// this barrel only.
export * from "./page";
export * from "./state";
export * from "./status";
export * from "./cloud";
export * from "./data-link";
export * from "./controls";
export * from "./data";
export * from "./feedback";
export * from "./layout";
export * from "./overlays";
export * from "./format";
export * from "./selection";
export * from "./technical-details";
export * from "./operation-lock";
export * from "./overlay-environment";
export { useResource, type Resource } from "../home/data";
