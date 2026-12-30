import { parseRepoConfig } from "../core/config.ts";
import { extractClosingIssueNumbers } from "../core/keywords.ts";
import { buildMatrix } from "../core/matrix.ts";
import { formatMarker, renderMatrixComment } from "../core/render.ts";
import {
  GHOST_LOGIN,
  type MergedPrCount,
  type PullRequestRaw,
  type PullRequestWithData,
  type RepoConfig,
} from "../core/types.ts";
import { type GitHubPort, getHttpStatus, type IssueComment } from "../github/port.ts";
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

function selectActorComments(
  comments: IssueComment[],
  marker: string,
  actorLogin: string,
  issueNumber: number,
  warnings: string[],
): IssueComment[] {
  const actor = actorLogin.toLowerCase();
  const matching = comments.filter((c) => c.body.includes(marker));
  const trusted = matching.filter((c) => c.authorLogin.toLowerCase() === actor);
  if (matching.length > trusted.length) {
    warnings.push(
      `Ignoring ${matching.length - trusted.length} comment(s) containing marker from other author(s) on issue #${issueNumber}`,
    );
  }
  trusted.sort((a, b) => a.id - b.id);
  return trusted;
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

  const prioritized = new Set<number>();
  const issues = new Set<number>();

  if (trigger.kind === "pull_request") {
    // Prioritize issues from `previousBody` so an unlinked issue is never dropped by the cap.
    if (trigger.previousBody) {
      for (const num of extractClosingIssueNumbers(trigger.previousBody, config.repo)) {
        prioritized.add(num);
      }
    }
    await collectPrClosingIssues(config, github, trigger.prNumber, issues, trigger.body);
  } else {
    let prNumbers = [...new Set(trigger.prNumbers)];
    if (prNumbers.length === 0 && trigger.headSha) {
      prNumbers = await github.findOpenPrsByCommit(trigger.headSha);
    }
    for (const prNumber of prNumbers) {
      await collectPrClosingIssues(config, github, prNumber, issues);
    }
  }

  const ordered = [
    // Unlinked issues removed from `previousBody` go first so the cap never drops them.
    ...[...prioritized].filter((n) => !issues.has(n)).sort((a, b) => a - b),
    ...[...prioritized].filter((n) => issues.has(n)).sort((a, b) => a - b),
    ...[...issues].filter((n) => !prioritized.has(n)).sort((a, b) => a - b),
  ];
  if (ordered.length > MAX_AFFECTED_ISSUES_PER_EVENT) {
    warnings.push(
      `Capping affected issues per event at ${MAX_AFFECTED_ISSUES_PER_EVENT} (found ${ordered.length})`,
    );
    return ordered.slice(0, MAX_AFFECTED_ISSUES_PER_EVENT);
  }
  return ordered;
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
    const { comments, truncated: commentsTruncated } = await github.listIssueComments(issueNumber);
    const actorComments = selectActorComments(
      comments,
      marker,
      actorLogin,
      issueNumber,
      summary.warnings,
    );

    if (uniquePrNumbers.length < effectiveMinPrs && actorComments.length === 0) {
      summary.skippedBelowThreshold++;
      continue;
    }

    let fetchFailures = 0;
    const fetched = await mapWithConcurrency(
      uniquePrNumbers,
      MAX_PR_FETCH_CONCURRENCY,
      async (
        prNumber,
      ): Promise<{
        raw: PullRequestRaw;
        fileResult: { files: PullRequestWithData["files"]; truncated: boolean };
      } | null> => {
        try {
          const [raw, fileResult] = await Promise.all([
            github.getPullRequestSnapshot(prNumber),
            github.getPullRequestFiles(prNumber),
          ]);
          return { raw, fileResult };
        } catch (err) {
          fetchFailures++;
          const msg = err instanceof Error ? err.message : String(err);
          summary.warnings.push(
            `Skipping PR #${prNumber} on issue #${issueNumber} due to fetch error: ${msg}`,
          );
          return null;
        }
      },
    );
    const snapshots = fetched.filter((item): item is NonNullable<typeof item> => item !== null);

    if (fetchFailures > 0 && snapshots.length < effectiveMinPrs) {
      summary.warnings.push(
        `Skipping comment write for issue #${issueNumber}: ${fetchFailures} PR fetch error(s) dropped usable count to ${snapshots.length}`,
      );
      continue;
    }

    const uniqueAuthors = [
      ...new Set(
        snapshots
          .map((s) => s.raw.authorLogin)
          .filter((login) => login.length > 0 && login.toLowerCase() !== GHOST_LOGIN),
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
        raw.authorLogin.toLowerCase() === GHOST_LOGIN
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

    if (actorComments.length === 0) {
      if (commentsTruncated) {
        summary.warnings.push(
          `Issue #${issueNumber} comments truncated at 50 pages without finding actor comment; skipping POST to avoid duplicates`,
        );
        continue;
      }
      await github.createIssueComment(issueNumber, body);
      summary.created++;
      continue;
    }

    let handled = false;
    for (const candidate of actorComments) {
      if (candidate.body === body) {
        summary.unchanged++;
        handled = true;
        break;
      }
      try {
        await github.updateIssueComment(candidate.id, body);
        summary.updated++;
        handled = true;
        break;
      } catch (err) {
        if (getHttpStatus(err) === 403) {
          summary.warnings.push(
            `Forbidden (403) updating comment #${candidate.id} on issue #${issueNumber}; trying next actor comment`,
          );
          continue;
        }
        throw err;
      }
    }

    if (!handled) {
      summary.warnings.push(
        `All existing actor comment(s) on issue #${issueNumber} returned 403; skipping POST to avoid duplicate spam`,
      );
    }
  }

  return summary;
}
