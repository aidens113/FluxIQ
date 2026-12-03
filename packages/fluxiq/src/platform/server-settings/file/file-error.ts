import type { ServerSettingsProblem } from "../problems/index.ts";

/** A settings file that cannot be used: every problem at once, one line each, `<file>: <key>: <problem>`, and never a secret's value. */
export class ServerSettingsFileError extends Error {
  readonly code = "fluxiq.settings_file_invalid";
  readonly file: string;
  /** One line per problem, each naming the file. */
  readonly problems: readonly string[];

  constructor(file: string, problems: readonly ServerSettingsProblem[]) {
    const lines = problems.map(({ at, problem }) => (at === undefined ? `${file}: ${problem}` : `${file}: ${at}: ${problem}`));
    super(lines.join("\n"));
    this.name = "ServerSettingsFileError";
    this.file = file;
    this.problems = lines;
    // The message is the whole story, for the person whose file it is: a host that prints a failure's stack adds nothing.
    this.stack = "";
  }
}
