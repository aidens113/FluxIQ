const SENTENCES: Readonly<Record<string, string>> = {
  none: "You have no plan yet. Choose one to run your Flows in the cloud.",
  "checkout-pending": "Your payment is still being confirmed.",
  active: "Your plan is active.",
  "past-due": "Your last payment did not go through. Your plan keeps working for now.",
  suspended: "Your plan is paused until the payment goes through.",
  "cancel-at-period-end": "Your plan ends at the end of this period.",
  ended: "Your plan has ended. Choose one to carry on.",
  restricted: "Your plan is on hold."
};

/** One plain sentence for the state of a workspace's plan, for the plan choice. */
export function planStateSentence(state: string): string {
  return SENTENCES[state] ?? "Your plan needs a look. Open Billing for details.";
}
