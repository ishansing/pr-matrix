import type { RepoRef } from "../core/types.ts";

export interface ActionConfig {
  token: string;
  repo: RepoRef;
  minPrs: number;
  maxRows: number;
  command: string;
  issueNumberOverride: number | null;
}

export type ParsedTrigger =
  | { kind: "issue"; issueNumber: number }
  | { kind: "pull_request"; prNumber: number; body: string; previousBody: string }
  | { kind: "workflow_run"; headSha: string; prNumbers: number[] };

const AUTHORIZED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const HANDLED_PR_ACTIONS = new Set([
  "opened",
  "synchronize",
  "reopened",
  "closed",
  "ready_for_review",
  "converted_to_draft",
  "edited",
]);

function parsePositiveInt(raw: string | undefined, name: string, fallback?: number): number {
  const value = raw?.trim() ?? "";
  if (value === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`Invalid ${name}: expected a positive integer`);
  }
  if (!/^[1-9][0-9]*$/.test(value)) {
    throw new Error(`Invalid ${name}: "${value}" is not a positive integer`);
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${name}: "${value}" is out of range`);
  }
  return parsed;
}

export function parseActionInputs(env: Record<string, string | undefined>): ActionConfig {
  const token = (env["INPUT_GITHUB-TOKEN"] ?? env.GITHUB_TOKEN ?? "").trim();
  if (!token) {
    throw new Error("Missing required github-token input");
  }

  const repoRaw = (env.GITHUB_REPOSITORY ?? "").trim();
  const repoMatch = /^([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/.exec(repoRaw);
  if (!repoMatch?.[1] || !repoMatch[2]) {
    throw new Error(`Invalid GITHUB_REPOSITORY: "${repoRaw}" (expected owner/repo)`);
  }

  const minPrs = parsePositiveInt(env["INPUT_MIN-PRS"], "min-prs", 2);
  const maxRows = parsePositiveInt(env["INPUT_MAX-ROWS"], "max-rows", 30);
  const command = (env.INPUT_COMMAND ?? "/pr-matrix").trim() || "/pr-matrix";
  const issueOverrideRaw = env["INPUT_ISSUE-NUMBER"]?.trim() ?? "";
  const issueNumberOverride =
    issueOverrideRaw === "" ? null : parsePositiveInt(issueOverrideRaw, "issue-number");

  return {
    token,
    repo: { owner: repoMatch[1], repo: repoMatch[2] },
    minPrs,
    maxRows,
    command,
    issueNumberOverride,
  };
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function authorizeAndParseEvent(
  eventName: string,
  payload: unknown,
  config: ActionConfig,
): ParsedTrigger | null {
  if (config.issueNumberOverride !== null) {
    return eventName === "workflow_dispatch"
      ? { kind: "issue", issueNumber: config.issueNumberOverride }
      : null;
  }

  const data = asRecord(payload);
  if (!data) return null;
  const action = typeof data.action === "string" ? data.action : "";

  if (eventName === "issue_comment") {
    if (action !== "created") return null;
    const issue = asRecord(data.issue);
    const comment = asRecord(data.comment);
    if (!issue || !comment) return null;
    if (
      "pull_request" in issue &&
      issue.pull_request !== undefined &&
      issue.pull_request !== null
    ) {
      return null;
    }
    const association =
      typeof comment.author_association === "string"
        ? comment.author_association.toUpperCase()
        : "";
    if (!AUTHORIZED_ASSOCIATIONS.has(association)) return null;
    const body = typeof comment.body === "string" ? comment.body.trim() : "";
    if (body !== config.command) return null;
    const issueNumber = typeof issue.number === "number" ? issue.number : NaN;
    if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) return null;
    return { kind: "issue", issueNumber };
  }

  // `pull_request` is used by the GitHub App webhook adapter (src/app/webhook.ts); public-fork Actions use `pull_request_target`.
  if (eventName === "pull_request_target" || eventName === "pull_request") {
    if (!HANDLED_PR_ACTIONS.has(action)) return null;
    const pr = asRecord(data.pull_request);
    if (!pr) return null;
    const prNumber = typeof pr.number === "number" ? pr.number : NaN;
    if (!Number.isSafeInteger(prNumber) || prNumber < 1) return null;
    const body = typeof pr.body === "string" ? pr.body : "";
    const changes = asRecord(data.changes);
    const changesBody = asRecord(changes?.body);
    const previousBody = typeof changesBody?.from === "string" ? changesBody.from : "";
    return { kind: "pull_request", prNumber, body, previousBody };
  }

  if (eventName === "workflow_run") {
    if (action !== "completed") return null;
    const run = asRecord(data.workflow_run);
    if (!run) return null;
    const headSha = typeof run.head_sha === "string" ? run.head_sha : "";
    const rawPrs = Array.isArray(run.pull_requests) ? run.pull_requests : [];
    const prNumbers: number[] = [];
    for (const item of rawPrs) {
      const rec = asRecord(item);
      const num = typeof rec?.number === "number" ? rec.number : NaN;
      if (Number.isSafeInteger(num) && num > 0) prNumbers.push(num);
    }
    if (prNumbers.length === 0 && headSha === "") return null;
    return { kind: "workflow_run", headSha, prNumbers };
  }

  return null;
}
