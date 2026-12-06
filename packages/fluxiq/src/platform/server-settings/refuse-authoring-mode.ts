/**
 * Start check refusing the retired `FLUXIQ_AUTHORING_MODE` environment variable whenever it names
 * anything other than `answer-first` (the only authoring mode since t1114). Not a registered
 * setting: unset or blank is accepted, `answer-first` is accepted, any other value throws.
 */
export function refuseLegacyAuthoringModeEnv(env: Readonly<Record<string, string | undefined>> = process.env): void {
  const raw = env["FLUXIQ_AUTHORING_MODE"];
  if (raw === undefined || raw.trim() === "" || raw.trim() === "answer-first") return;
  throw new Error("FLUXIQ_AUTHORING_MODE must be one of answer-first. Unset it to use answer-first.");
}
