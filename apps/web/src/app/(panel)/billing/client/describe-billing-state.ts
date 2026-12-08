import type { StatusTone } from "../../../../features/panel-kit";
import { formatDate } from "./format";
import type { BillingAccount } from "./types";

/** How a plan's state reads on the billing page: a chip and one plain sentence. */
export type BillingStateView = { tone: StatusTone; label: string; sentence: string };

/** `periodEndMs` is the newest invoice's period end, the date a cancelled plan runs to. */
export function describeBillingState(account: BillingAccount, periodEndMs: number | null): BillingStateView {
  switch (account.state) {
    case "checkout-pending":
      return { tone: "waiting", label: "Waiting for payment", sentence: "Your checkout is open and waiting for payment. This page updates once the payment is confirmed." };
    case "active":
      return { tone: "ok", label: "Active", sentence: "Your plan is active." };
    case "past-due":
      return {
        tone: "warn",
        label: "Payment overdue",
        sentence: account.graceEndsAt === undefined
          ? "Your last payment did not go through. Update your payment details to keep your plan."
          : `Your last payment did not go through. Your plan keeps working until ${formatDate(account.graceEndsAt)}. Update your payment details before then.`
      };
    case "suspended":
      return { tone: "danger", label: "Suspended", sentence: "Your plan is paused until the payment goes through. Update your payment details to start it again." };
    case "cancel-at-period-end":
      return {
        tone: "warn",
        label: "Ending",
        sentence: periodEndMs === null ? "Your plan ends at the end of this billing period." : `Your plan ends on ${formatDate(periodEndMs)}.`
      };
    case "ended":
      return {
        tone: "neutral",
        label: "Ended",
        sentence: account.retentionEndsAt === undefined
          ? "Your plan has ended."
          : `Your plan has ended. Your data is kept until ${formatDate(account.retentionEndsAt)}. Choose a plan before then to keep it.`
      };
    case "restricted":
      return { tone: "danger", label: "On hold", sentence: "Your plan is on hold. Contact support to find out why." };
    default:
      return { tone: "neutral", label: "Unknown", sentence: "Your plan needs a look. Contact support if this stays." };
  }
}
