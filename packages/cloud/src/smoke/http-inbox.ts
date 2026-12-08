import type { MailpitRead } from "./inbox-reader.ts";

/** Reads Mailpit's API on this machine's loopback port (`mailUi`), where the local-docker driver publishes it. */
export function mailpitOverHttp(mailUi: string): MailpitRead {
  return async (path) => {
    const answer = await fetch(`${mailUi}${path}`).catch((error: Error) => error);
    if (answer instanceof Error) return answer;
    return { status: answer.status, body: await answer.text() };
  };
}
