import { notFound } from "next/navigation";
import { commerceConfig } from "../../../server/commerce";
import { BillingPage } from "./client";

export const metadata = { title: "Billing" };
// The commerce configuration is read on every request, never baked in at build time.
export const dynamic = "force-dynamic";

/** The plan, what it holds and used, and the invoices. Not found where the server bills nothing. */
export default function Page() {
  if (commerceConfig() === null) notFound();
  return <BillingPage />;
}
