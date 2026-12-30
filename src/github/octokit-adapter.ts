import { extractClosingIssueNumbers } from "../core/keywords.ts";
import type {
  CheckItem,
  DiffFile,
  MergeableState,
  MergedPrCount,
  PullRequestRaw,
  RepoRef,
} from "../core/types.ts";
import type { GitHubPort, IssueComment } from "./port.ts";
import {
  ISSUE_CLOSING_PRS_QUERY,
  ISSUE_CROSS_REFS_QUERY,
  PR_CLOSING_ISSUES_QUERY,
  PR_SNAPSHOT_QUERY,
} from "./queries.ts";

export interface OctokitResponse {
  data: unknown;
  headers?: Record<string, string | number | undefined>;
}

export interface OctokitLike {
  graphql(query: string, parameters?: Record<string, unknown>): Promise<unknown>;
  request(route: string, parameters?: Record<string, unknown>): Promise<OctokitResponse>;
}

export interface OctokitAdapterOptions {
  maxRetryDelayMs?: number;
}

const MAX_PR_FILES = 3000;
const PER_PAGE = 100;
const SEARCH_RESULT_CAP = 1000;
const GRAPHQL_SEARCH_BATCH_SIZE = 10;
const DEFAULT_MAX_RETRY_DELAY_MS = 10_000;

interface PageInfo {
  hasNextPage?: boolean;
  endCursor?: string | null;
}

function parseRetryAfterMs(err: unknown, maxDelayMs: number): number | null {
  if (typeof err !== "object" || err === null) return null;
  const status = (err as { status?: unknown }).status;
  if (status !== 403 && status !== 429) return null;
  const headers = (err as { response?: { headers?: Record<string, unknown> } }).response?.headers;
  const raw = headers?.["retry-after"];
  const remaining = headers?.["x-ratelimit-remaining"];
  const isRateLimit = status === 429 || raw !== undefined || String(remaining) === "0";
  if (!isRateLimit) return null;
  const seconds = typeof raw === "string" || typeof raw === "number" ? Number(raw) : 1;
  if (!Number.isFinite(seconds) || seconds < 0) return Math.min(1000, maxDelayMs);
  return Math.min(seconds * 1000, maxDelayMs);
}

function mapMergeableState(raw: unknown): MergeableState {
  if (raw === "MERGEABLE") return "mergeable";
  if (raw === "CONFLICTING") return "conflicting";
  return "unknown";
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OctokitAdapter implements GitHubPort {
  private readonly octokit: OctokitLike;
  private readonly repo: RepoRef;
  private readonly maxRetryDelayMs: number;
  private cachedActorLogin: string | null = null;

  constructor(octokit: OctokitLike, repo: RepoRef, opts: OctokitAdapterOptions = {}) {
    this.octokit = octokit;
    this.repo = repo;
    this.maxRetryDelayMs = opts.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
  }

  async getActorLogin(): Promise<string> {
    if (this.cachedActorLogin !== null) return this.cachedActorLogin;
    try {
      const resp = await this.octokit.request("GET /user");
      const login = (resp.data as { login?: unknown } | null)?.login;
      if (typeof login === "string" && login.length > 0) {
        this.cachedActorLogin = login;
        return login;
      }
    } catch (err) {
      const status =
        typeof err === "object" && err !== null ? (err as { status?: unknown }).status : null;
      if (status !== 403) throw err;
    }
    this.cachedActorLogin = "github-actions[bot]";
    return this.cachedActorLogin;
  }

  async getRepoConfig(): Promise<string | null> {
    try {
      // Omit `ref` so GitHub reads strictly from the default branch (TM-001 / TM-009).
      const resp = await this.octokit.request("GET /repos/{owner}/{repo}/contents/{path}", {
        owner: this.repo.owner,
        repo: this.repo.repo,
        path: ".github/pr-matrix.json",
      });
      const data = resp.data as { type?: unknown; encoding?: unknown; content?: unknown } | null;
      if (data?.type !== "file" || data.encoding !== "base64") return null;
      if (typeof data.content !== "string") return null;
      return Buffer.from(data.content, "base64").toString("utf8");
    } catch (err) {
      const status =
        typeof err === "object" && err !== null ? (err as { status?: unknown }).status : null;
      if (status === 404) return null;
      throw err;
    }
  }

  async getPrClosingIssues(prNumber: number): Promise<{ body: string; issueNumbers: number[] }> {
    const currentRepo = `${this.repo.owner}/${this.repo.repo}`.toLowerCase();
    const issueNumbers = new Set<number>();
    let body = "";
    let cursor: string | null = null;

    while (true) {
      const resp = (await this.octokit.graphql(PR_CLOSING_ISSUES_QUERY, {
        owner: this.repo.owner,
        repo: this.repo.repo,
        number: prNumber,
        cursor,
      })) as {
        repository?: {
          pullRequest?: {
            body?: string | null;
            closingIssuesReferences?: {
              nodes?: Array<{ number?: number; repository?: { nameWithOwner?: string } } | null>;
              pageInfo?: PageInfo;
            };
          } | null;
        };
      };

      const pr = resp.repository?.pullRequest;
      if (!pr) break;
      if (!body && typeof pr.body === "string") body = pr.body;

      const conn = pr.closingIssuesReferences;
      for (const node of conn?.nodes ?? []) {
        const refRepo = node?.repository?.nameWithOwner?.toLowerCase();
        if (refRepo && refRepo !== currentRepo) continue;
        if (typeof node?.number === "number" && node.number > 0) {
          issueNumbers.add(node.number);
        }
      }

      if (!conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) break;
      cursor = conn.pageInfo.endCursor;
    }

    return { body, issueNumbers: [...issueNumbers].sort((a, b) => a - b) };
  }

  async findOpenPrsByCommit(sha: string): Promise<number[]> {
    const open = new Set<number>();
    let page = 1;

    while (true) {
      const resp = await this.octokit.request(
        "GET /repos/{owner}/{repo}/commits/{commit_sha}/pulls",
        {
          owner: this.repo.owner,
          repo: this.repo.repo,
          commit_sha: sha,
          per_page: PER_PAGE,
          page,
        },
      );
      const rows = Array.isArray(resp.data) ? resp.data : [];
      for (const row of rows) {
        if (
          typeof row === "object" &&
          row !== null &&
          (row as { state?: unknown }).state === "open" &&
          typeof (row as { number?: unknown }).number === "number"
        ) {
          open.add((row as { number: number }).number);
        }
      }
      if (rows.length < PER_PAGE) break;
      page++;
    }

    return [...open].sort((a, b) => a - b);
  }

  async getIssueCompetingPrs(
    issueNumber: number,
  ): Promise<{ issueCreatedAt: string; prNumbers: number[] }> {
    const prNumbers = new Set<number>();
    let issueCreatedAt = "";
    let cursor: string | null = null;

    while (true) {
      const resp = (await this.octokit.graphql(ISSUE_CLOSING_PRS_QUERY, {
        owner: this.repo.owner,
        repo: this.repo.repo,
        number: issueNumber,
        cursor,
      })) as {
        repository?: {
          issue?: {
            createdAt?: string;
            closedByPullRequestsReferences?: {
              nodes?: Array<{ number?: number } | null>;
              pageInfo?: PageInfo;
            };
          } | null;
        };
      };

      const issue = resp.repository?.issue;
      if (!issue) break;
      if (!issueCreatedAt && typeof issue.createdAt === "string") {
        issueCreatedAt = issue.createdAt;
      }

      const conn = issue.closedByPullRequestsReferences;
      for (const node of conn?.nodes ?? []) {
        if (typeof node?.number === "number" && node.number > 0) {
          prNumbers.add(node.number);
        }
      }

      if (!conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) break;
      cursor = conn.pageInfo.endCursor;
    }

    cursor = null;
    while (true) {
      const resp = (await this.octokit.graphql(ISSUE_CROSS_REFS_QUERY, {
        owner: this.repo.owner,
        repo: this.repo.repo,
        number: issueNumber,
        cursor,
      })) as {
        repository?: {
          issue?: {
            timelineItems?: {
              nodes?: Array<{
                isCrossRepository?: boolean;
                source?: {
                  __typename?: string;
                  number?: number;
                  state?: string;
                  body?: string | null;
                } | null;
              } | null>;
              pageInfo?: PageInfo;
            };
          } | null;
        };
      };

      const conn = resp.repository?.issue?.timelineItems;
      for (const node of conn?.nodes ?? []) {
        if (!node || node.isCrossRepository) continue;
        const src = node.source;
        if (src?.__typename !== "PullRequest" || src.state !== "OPEN") continue;
        if (typeof src.number !== "number" || src.number <= 0) continue;
        const body = typeof src.body === "string" ? src.body : "";
        if (extractClosingIssueNumbers(body, this.repo).includes(issueNumber)) {
          prNumbers.add(src.number);
        }
      }

      if (!conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) break;
      cursor = conn.pageInfo.endCursor;
    }

    return {
      issueCreatedAt,
      prNumbers: [...prNumbers].sort((a, b) => a - b),
    };
  }

  async getPullRequestSnapshot(prNumber: number): Promise<PullRequestRaw> {
    const checks: CheckItem[] = [];
    let metadata: Omit<PullRequestRaw, "checks"> | null = null;
    let cursor: string | null = null;

    while (true) {
      const resp = (await this.octokit.graphql(PR_SNAPSHOT_QUERY, {
        owner: this.repo.owner,
        repo: this.repo.repo,
        number: prNumber,
        cursor,
      })) as {
        repository?: {
          pullRequest?: {
            number: number;
            title: string;
            url: string;
            isDraft: boolean;
            mergeable?: string | null;
            headRefOid: string;
            createdAt: string;
            author?: { login?: string } | null;
            commits?: {
              nodes?: Array<{
                commit?: {
                  statusCheckRollup?: {
                    contexts?: {
                      nodes?: Array<{
                        __typename?: string;
                        status?: string | null;
                        conclusion?: string | null;
                        state?: string | null;
                      } | null>;
                      pageInfo?: PageInfo;
                    };
                  } | null;
                };
              } | null>;
            };
          } | null;
        };
      };

      const pr = resp.repository?.pullRequest;
      if (!pr) {
        throw new Error(`Pull request #${prNumber} not found`);
      }

      if (metadata === null) {
        metadata = {
          number: pr.number,
          title: pr.title,
          url: pr.url,
          authorLogin: pr.author?.login ?? "ghost",
          isDraft: pr.isDraft,
          mergeable: mapMergeableState(pr.mergeable),
          headSha: pr.headRefOid,
          createdAt: pr.createdAt,
        };
      }

      const conn = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
      for (const ctx of conn?.nodes ?? []) {
        if (ctx?.__typename === "CheckRun") {
          checks.push({
            kind: "check_run",
            status: ctx.status ?? null,
            conclusion: ctx.conclusion ?? null,
          });
        } else if (ctx?.__typename === "StatusContext") {
          checks.push({
            kind: "status_context",
            state: ctx.state ?? null,
          });
        }
      }

      if (!conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) break;
      cursor = conn.pageInfo.endCursor;
    }

    if (metadata === null) {
      throw new Error(`Pull request #${prNumber} not found`);
    }

    return { ...metadata, checks };
  }

  async getPullRequestFiles(prNumber: number): Promise<{ files: DiffFile[]; truncated: boolean }> {
    const files: DiffFile[] = [];
    let page = 1;

    while (files.length < MAX_PR_FILES) {
      const resp = await this.octokit.request(
        "GET /repos/{owner}/{repo}/pulls/{pull_number}/files",
        {
          owner: this.repo.owner,
          repo: this.repo.repo,
          pull_number: prNumber,
          per_page: PER_PAGE,
          page,
        },
      );

      const batch = Array.isArray(resp.data) ? resp.data : [];
      for (const item of batch) {
        if (typeof item !== "object" || item === null) continue;
        const rec = item as {
          filename?: unknown;
          additions?: unknown;
          deletions?: unknown;
          patch?: unknown;
        };
        if (typeof rec.filename !== "string") continue;
        files.push({
          filename: rec.filename,
          additions: typeof rec.additions === "number" ? rec.additions : 0,
          deletions: typeof rec.deletions === "number" ? rec.deletions : 0,
          patch: typeof rec.patch === "string" ? rec.patch : undefined,
        });
        if (files.length >= MAX_PR_FILES) break;
      }

      if (batch.length < PER_PAGE) {
        return { files, truncated: false };
      }
      page++;
    }

    return { files, truncated: true };
  }

  async getAuthorMergedPrCounts(logins: string[]): Promise<Map<string, MergedPrCount>> {
    const unique = [...new Set(logins)];
    const results = new Map<string, MergedPrCount>();
    const searchable: string[] = [];

    for (const login of unique) {
      if (!login || login.toLowerCase() === "ghost") {
        results.set(login, { kind: "unavailable" });
      } else {
        searchable.push(login);
      }
    }

    for (let i = 0; i < searchable.length; i += GRAPHQL_SEARCH_BATCH_SIZE) {
      const batch = searchable.slice(i, i + GRAPHQL_SEARCH_BATCH_SIZE);
      const missing: string[] = [];

      try {
        const varDefs = batch.map((_, idx) => `$q${idx}: String!`).join(", ");
        const fields = batch
          .map((_, idx) => `u${idx}: search(type: ISSUE, query: $q${idx}) { issueCount }`)
          .join("\n");
        const query = `query AuthorMergedCounts(${varDefs}) {\n${fields}\n}`;
        const vars: Record<string, unknown> = {};
        for (let idx = 0; idx < batch.length; idx++) {
          vars[`q${idx}`] =
            `repo:${this.repo.owner}/${this.repo.repo} type:pr is:merged author:${batch[idx]}`;
        }

        const resp = (await this.octokit.graphql(query, vars)) as Record<
          string,
          { issueCount?: unknown } | undefined
        >;

        for (let idx = 0; idx < batch.length; idx++) {
          const login = batch[idx] ?? "";
          const count = resp?.[`u${idx}`]?.issueCount;
          if (typeof count === "number" && Number.isFinite(count) && count >= 0) {
            results.set(
              login,
              count >= SEARCH_RESULT_CAP
                ? { kind: "capped", count: SEARCH_RESULT_CAP }
                : { kind: "exact", count },
            );
          } else {
            missing.push(login);
          }
        }
      } catch {
        missing.push(...batch);
      }

      for (const login of missing) {
        const q = `repo:${this.repo.owner}/${this.repo.repo} type:pr is:merged author:${login}`;
        results.set(login, await this.queryMergedCountWithRetry(q));
      }
    }

    return results;
  }

  private async queryMergedCountWithRetry(query: string): Promise<MergedPrCount> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await this.octokit.request("GET /search/issues", {
          q: query,
          per_page: 1,
        });
        const data = resp.data as { total_count?: unknown; incomplete_results?: unknown };
        const total = typeof data.total_count === "number" ? data.total_count : 0;
        const incomplete = data.incomplete_results === true;
        if (total >= SEARCH_RESULT_CAP) {
          return { kind: "capped", count: SEARCH_RESULT_CAP };
        }
        if (incomplete) {
          return { kind: "capped", count: total };
        }
        return { kind: "exact", count: total };
      } catch (err) {
        const delayMs = attempt === 0 ? parseRetryAfterMs(err, this.maxRetryDelayMs) : null;
        if (delayMs !== null) {
          await sleep(delayMs);
          continue;
        }
        return { kind: "unavailable" };
      }
    }
    return { kind: "unavailable" };
  }

  async listIssueComments(issueNumber: number): Promise<IssueComment[]> {
    const comments: IssueComment[] = [];
    let page = 1;

    while (true) {
      const resp = await this.octokit.request(
        "GET /repos/{owner}/{repo}/issues/{issue_number}/comments",
        {
          owner: this.repo.owner,
          repo: this.repo.repo,
          issue_number: issueNumber,
          per_page: PER_PAGE,
          page,
        },
      );
      const batch = Array.isArray(resp.data) ? resp.data : [];
      for (const item of batch) {
        if (typeof item !== "object" || item === null) continue;
        const rec = item as {
          id?: unknown;
          body?: unknown;
          user?: { login?: unknown; type?: unknown } | null;
        };
        if (typeof rec.id !== "number") continue;
        comments.push({
          id: rec.id,
          body: typeof rec.body === "string" ? rec.body : "",
          authorLogin: typeof rec.user?.login === "string" ? rec.user.login : "ghost",
          authorType: typeof rec.user?.type === "string" ? rec.user.type : "User",
        });
      }
      if (batch.length < PER_PAGE) break;
      page++;
    }

    return comments;
  }

  async createIssueComment(issueNumber: number, body: string): Promise<void> {
    await this.octokit.request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", {
      owner: this.repo.owner,
      repo: this.repo.repo,
      issue_number: issueNumber,
      body,
    });
  }

  async updateIssueComment(commentId: number, body: string): Promise<void> {
    await this.octokit.request("PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}", {
      owner: this.repo.owner,
      repo: this.repo.repo,
      comment_id: commentId,
      body,
    });
  }
}
