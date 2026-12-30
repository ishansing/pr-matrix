import { parseRepoConfig } from "../core/config.ts";
import { extractClosingIssueNumbers } from "../core/keywords.ts";
import { buildMatrix } from "../core/matrix.ts";
import { formatMarker, renderMatrixComment } from "../core/render.ts";
import type { MergedPrCount, PullRequestWithData, RepoConfig } from "../core/types.ts";
import type { GitHubPort, IssueComment } from "../github/port.ts";
import type { ActionConfig, ParsedTrigger } from "./events.ts";

const MAX_AFFECTED_ISSUES_PER_EVENT = 10;
const MAX_PR_FETCH_CONCURRENCY = 5;

export interface RunSummary {
  issuesProcessed: number;
  created: number;
  updated: number;
  unchanged: number;
  skippedBelowThreshold: number;
  warnings: string[];
}

function isHttpStatus(err: unknown, status: number): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === status
  );
}

function selectCanonicalComment(
  comments: IssueComment[],
  marker: string,
  actorLogin: string,
  issueNumber: number,
  warnings: string[],
): IssueComment | null {
  const actor = actorLogin.toLowerCase();
  const matching = comments.filter((c) => c.body.includes(marker));
  const trusted = matching.filter((c) => c.authorLogin.toLowerCase() === actor);
  if (matching.length > trusted.length) {
    warnings.push(
      `Ignoring ${matching.length - trusted.length} comment(s) containing marker from other author(s) on issue #${issueNumber}`,
    );
  }
  if (trusted.length === 0) return null;
  trusted.sort((a, b) => a.id - b.id);
  return trusted[0] ?? null;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      const item = items[idx];
      if (item === undefined) continue;
      results[idx] = await fn(item);
    }
  });
  await Promise.all(workers);
  return results;
}

async function collectPrClosingIssues(
  config: ActionConfig,
  github: GitHubPort,
  prNumber: number,
  issues: Set<number>,
  bodyFallback = "",
): Promise<void> {
  const closing = await github.getPrClosingIssues(prNumber);
  for (const num of closing.issueNumbers) issues.add(num);
  for (const num of extractClosingIssueNumbers(bodyFallback || closing.body, config.repo)) {
    issues.add(num);
  }
}

async function resolveAffectedIssues(
  config: ActionConfig,
  trigger: ParsedTrigger,
  github: GitHubPort,
  warnings: string[],
): Promise<number[]> {
  if (trigger.kind === "issue") return [trigger.issueNumber];

  const issues = new Set<number>();

  if (trigger.kind === "pull_request") {
    await collectPrClosingIssues(config, github, trigger.prNumber, issues, trigger.body);
    if (trigger.previousBody) {
      for (const num of extractClosingIssueNumbers(trigger.previousBody, config.repo)) {
        issues.add(num);
      }
    }
  } else {
    let prNumbers = [...new Set(trigger.prNumbers)];
    if (prNumbers.length === 0 && trigger.headSha) {
      prNumbers = await github.findOpenPrsByCommit(trigger.headSha);
    }
    for (const prNumber of prNumbers) {
      await collectPrClosingIssues(config, github, prNumber, issues);
    }
  }

  const sorted = [...issues].sort((a, b) => a - b);
  if (sorted.length > MAX_AFFECTED_ISSUES_PER_EVENT) {
    warnings.push(
      `Capping affected issues per event at ${MAX_AFFECTED_ISSUES_PER_EVENT} (found ${sorted.length})`,
    );
    return sorted.slice(0, MAX_AFFECTED_ISSUES_PER_EVENT);
  }
  return sorted;
}

export async function runPrMatrix(
  config: ActionConfig,
  trigger: ParsedTrigger,
  github: GitHubPort,
): Promise<RunSummary> {
  const summary: RunSummary = {
    issuesProcessed: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    skippedBelowThreshold: 0,
    warnings: [],
  };

  const issueNumbers = await resolveAffectedIssues(config, trigger, github, summary.warnings);
  if (issueNumbers.length === 0) return summary;

  let repoConfig: RepoConfig | null = null;
  try {
    const rawConfig = await github.getRepoConfig();
    if (rawConfig !== null) {
      const parsed = parseRepoConfig(rawConfig);
      if (parsed.warning) summary.warnings.push(parsed.warning);
      repoConfig = parsed.config;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    summary.warnings.push(`Could not read .github/pr-matrix.json from default branch: ${msg}`);
  }

  const effectiveMinPrs = repoConfig?.minPrs ?? config.minPrs;
  const effectiveMaxRows = repoConfig?.maxRows ?? config.maxRows;
  const actorLogin = await github.getActorLogin();

  for (const issueNumber of issueNumbers) {
    summary.issuesProcessed++;
    const marker = formatMarker(issueNumber);
    const { issueCreatedAt, prNumbers } = await github.getIssueCompetingPrs(issueNumber);
    const uniquePrNumbers = [...new Set(prNumbers)].sort((a, b) => a - b);
    const comments = await github.listIssueComments(issueNumber);
    const canonical = selectCanonicalComment(
      comments,
      marker,
      actorLogin,
      issueNumber,
      summary.warnings,
    );

    if (uniquePrNumbers.length < effectiveMinPrs && canonical === null) {
      summary.skippedBelowThreshold++;
      continue;
    }

    const snapshots = await mapWithConcurrency(
      uniquePrNumbers,
      MAX_PR_FETCH_CONCURRENCY,
      async (prNumber) => {
        const [raw, fileResult] = await Promise.all([
          github.getPullRequestSnapshot(prNumber),
          github.getPullRequestFiles(prNumber),
        ]);
        return { raw, fileResult };
      },
    );

    const uniqueAuthors = [
      ...new Set(
        snapshots
          .map((s) => s.raw.authorLogin)
          .filter((login) => login.length > 0 && login.toLowerCase() !== "ghost"),
      ),
    ];

    let authorCounts = new Map<string, MergedPrCount>();
    if (uniqueAuthors.length > 0) {
      try {
        authorCounts = await github.getAuthorMergedPrCounts(uniqueAuthors);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        summary.warnings.push(
          `Failed fetching author merged PR counts for issue #${issueNumber}: ${msg}`,
        );
      }
    }

    const prs: PullRequestWithData[] = snapshots.map(({ raw, fileResult }) => {
      const mergedPrCount: MergedPrCount =
        raw.authorLogin.toLowerCase() === "ghost"
          ? { kind: "unavailable" }
          : (authorCounts.get(raw.authorLogin) ?? { kind: "unavailable" });
      return {
        ...raw,
        files: fileResult.files,
        filesTruncated: fileResult.truncated,
        mergedPrCount,
      };
    });

    const matrix = buildMatrix({
      repo: config.repo,
      issueNumber,
      issueCreatedAt,
      prs,
      config: repoConfig
        ? { ignorePaths: repoConfig.ignorePaths, testPaths: repoConfig.testPaths }
        : undefined,
    });
    const body = renderMatrixComment(matrix, {
      minPrs: effectiveMinPrs,
      maxRows: effectiveMaxRows,
    });

    if (canonical === null) {
      await github.createIssueComment(issueNumber, body);
      summary.created++;
      continue;
    }

    if (canonical.body === body) {
      summary.unchanged++;
      continue;
    }

    try {
      await github.updateIssueComment(canonical.id, body);
      summary.updated++;
    } catch (err) {
      if (isHttpStatus(err, 403)) {
        summary.warnings.push(
          `Forbidden updating comment #${canonical.id} on issue #${issueNumber}; creating a new comment instead`,
        );
        await github.createIssueComment(issueNumber, body);
        summary.created++;
      } else {
        throw err;
      }
    }
  }

  return summary;
}
