import { createHmac, timingSafeEqual } from "node:crypto";
import type { GitHubPort } from "../github/port.ts";
import {
  type ActionConfig,
  asRecord,
  authorizeAndParseEvent,
  type ParsedTrigger,
} from "./events.ts";
import { type RunSummary, runPrMatrix } from "./run.ts";

// Constant-time verification of GitHub's `X-Hub-Signature-256` webhook header.
export function verifyWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!secret || !signatureHeader?.startsWith("sha256=")) {
    return false;
  }
  const providedHex = signatureHeader.slice("sha256=".length);
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const provided = Buffer.from(providedHex, "hex");
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

// Normalizes GitHub App webhook events (including `check_suite` completed) onto the shared trigger model.
export function parseWebhookTrigger(
  eventName: string,
  payload: unknown,
  config: ActionConfig,
): ParsedTrigger | null {
  if (eventName === "check_suite") {
    const data = asRecord(payload);
    if (data?.action !== "completed") return null;
    const suite = asRecord(data.check_suite);
    if (!suite) return null;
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
