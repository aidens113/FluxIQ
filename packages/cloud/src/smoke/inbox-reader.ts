/** One GET of Mailpit's API by path (`/api/v1/...`): its status and body, or the error that kept it from answering. */
export type MailpitRead = (path: string) => Promise<{ status: number; body: string } | Error>;
