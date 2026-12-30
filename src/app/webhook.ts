import type { GitHubPort } from "../github/port.ts";
import { type ActionConfig, authorizeAndParseEvent, type ParsedTrigger } from "./events.ts";
import { type RunSummary, runPrMatrix } from "./run.ts";

// Normalizes GitHub App webhook events (including `check_suite` completed) onto the shared trigger model.
export function parseWebhookTrigger(
  eventName: string,
  payload: unknown,
  config: ActionConfig,
): ParsedTrigger | null {
  if (eventName === "check_suite") {
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      return null;
    }
    const data = payload as Record<string, unknown>;
    if (data.action !== "completed") return null;
    const suite = data.check_suite;
    if (typeof suite !== "object" || suite === null || Array.isArray(suite)) {
      return null;
    }
    return authorizeAndParseEvent(
      "workflow_run",
      { action: "completed", workflow_run: suite },
      config,
    );
  }

  return authorizeAndParseEvent(eventName, payload, config);
}

export async function handleWebhookEvent(
  eventName: string,
  payload: unknown,
  config: ActionConfig,
  github: GitHubPort,
): Promise<RunSummary | null> {
  const trigger = parseWebhookTrigger(eventName, payload, config);
  if (!trigger) return null;
  return runPrMatrix(config, trigger, github);
}
