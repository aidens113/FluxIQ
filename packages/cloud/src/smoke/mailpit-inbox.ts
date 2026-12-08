import type { MailpitRead } from "./inbox-reader.ts";

type SearchAnswer = { messages?: { ID: string }[] };
type MessageAnswer = { Text?: string };

/**
 * Reads the Mailpit sink's API for the smoke, through `read` (over HTTP on
 * this machine, or from a one-shot container where the deployment runs):
 * waits for the message sent to one address and answers its text. Waiting is
 * bounded by `deadlineMs` because the smoke is a test that must report, not a
 * product path; the failure says what was observed.
 */
export async function waitForMailText(read: MailpitRead, recipient: string, sleep: (ms: number) => Promise<void>, deadlineMs = 90_000): Promise<string> {
  const query = encodeURIComponent(`to:"${recipient}"`);
  const started = Date.now();
  let observed = "no answer yet";
  while (Date.now() - started < deadlineMs) {
    const search = await read(`/api/v1/search?query=${query}`);
    if (search instanceof Error) observed = `Mailpit unreachable (${search.message})`;
    else if (search.status !== 200) observed = `Mailpit answered ${search.status}`;
    else {
      const id = (JSON.parse(search.body) as SearchAnswer).messages?.[0]?.ID;
      if (id !== undefined) {
        const message = await read(`/api/v1/message/${encodeURIComponent(id)}`);
        if (message instanceof Error) throw new Error(`Mailpit could not be read for message ${id} (${message.message}).`);
        if (message.status !== 200) throw new Error(`Mailpit answered ${message.status} for message ${id}.`);
        return (JSON.parse(message.body) as MessageAnswer).Text ?? "";
      }
      observed = "no message for that address";
    }
    await sleep(500);
  }
  throw new Error(`No email reached ${recipient} in Mailpit within ${deadlineMs / 1000} s (${observed}).`);
}
