import { pathToFileURL } from "node:url";
import { formatAbBenchmarkMarkdown, runSymbolicAbBenchmark } from "./benchmark-ab.ts";

/** Runs the reproducible 5-environment A/B benchmark and writes the formatted Markdown report. */
export async function runKnowledgeTrainerCli(
  write: (text: string) => void = (text) => {
    process.stdout.write(`${text}\n`);
  }
): Promise<string> {
  const report = await runSymbolicAbBenchmark();
  const markdown = formatAbBenchmarkMarkdown(report);
  write(markdown);
  return markdown;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  await runKnowledgeTrainerCli();
}
