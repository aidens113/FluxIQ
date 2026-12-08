import { UsagePage } from "./client";

export const metadata = { title: "Usage" };

/** Estimated model cost by month, and spending limits. Works on every panel, with or without billing. */
export default function Page() {
  return <UsagePage />;
}
