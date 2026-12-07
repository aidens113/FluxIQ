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
export {
  ActionLink, Button, ClipboardButton, Combobox, Field, IconButton, Menu, Segmented,
  DataTable, KeyValue, List, ListRow, Pagination,
  EmptyState, InlineNotice, LoadingState, Progress, Skeleton,
  Breadcrumb, Toolbar, Tooltip,
  AlertDialog, Drawer, Modal
} from "../programs/components";
export type { ButtonSize, ButtonVariant, AlertTone, DialogProps } from "../programs/components";
export { useResource, type Resource } from "../home/data";
