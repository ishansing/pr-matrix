import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Octokit } from "octokit";
import { authorizeAndParseEvent, parseActionInputs } from "../app/events.ts";
import { runPrMatrix } from "../app/run.ts";
import { OctokitAdapter } from "../github/octokit-adapter.ts";

function escapeWorkflowAnnotation(message: string): string {
  return message.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function logWarning(message: string): void {
  console.log(`::warning::${escapeWorkflowAnnotation(message)}`);
}

function logError(message: string): void {
  console.error(`::error::${escapeWorkflowAnnotation(message)}`);
}

export async function main(env: Record<string, string | undefined> = process.env): Promise<void> {
  const config = parseActionInputs(env);
  const eventName = (env.GITHUB_EVENT_NAME ?? "").trim();
  const eventPath = (env.GITHUB_EVENT_PATH ?? "").trim();
  const payload: unknown = eventPath ? JSON.parse(readFileSync(eventPath, "utf8")) : {};

  const trigger = authorizeAndParseEvent(eventName, payload, config);
  if (!trigger) {
    console.log(`pr-matrix: no matching trigger for event "${eventName || "unknown"}"`);
    return;
  }

  const octokit = new Octokit({ auth: config.token });
  const adapter = new OctokitAdapter(octokit, config.repo);
  const summary = await runPrMatrix(config, trigger, adapter);

  for (const warning of summary.warnings) {
    logWarning(warning);
  }
  console.log(
    `pr-matrix: issues=${summary.issuesProcessed} created=${summary.created} updated=${summary.updated} unchanged=${summary.unchanged} skipped=${summary.skippedBelowThreshold}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    logError(message);
    process.exitCode = 1;
  });
}
