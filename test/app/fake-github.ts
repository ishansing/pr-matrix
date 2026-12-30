import type { DiffFile, MergedPrCount, PullRequestRaw } from "../../src/core/types.ts";
import type { GitHubPort, IssueComment } from "../../src/github/port.ts";

export class FakeGitHubAdapter implements GitHubPort {
  prClosing = new Map<number, { body: string; issueNumbers: number[] }>();
  commitPrs = new Map<string, number[]>();
  issues = new Map<number, { issueCreatedAt: string; prNumbers: number[] }>();
  prs = new Map<number, PullRequestRaw>();
  files = new Map<number, { files: DiffFile[]; truncated: boolean }>();
  authorCounts = new Map<string, MergedPrCount>();
  comments = new Map<number, IssueComment[]>();
  actorLogin = "github-actions[bot]";
  repoConfigRaw: string | null = null;
  failRepoConfig = false;

  calls = {
    authorCountBatches: [] as string[][],
    created: [] as Array<{ issueNumber: number; body: string }>,
    updated: [] as Array<{ commentId: number; body: string }>,
    findOpenPrsByCommit: [] as string[],
  };

  failUpdateIds = new Set<number>();
  failAuthorLookup = false;
  commentsTruncated = false;
  nextCommentId = 1000;

  async getActorLogin(): Promise<string> {
    return this.actorLogin;
  }

  async getRepoConfig(): Promise<string | null> {
    if (this.failRepoConfig) {
      const err = new Error("Forbidden") as Error & { status?: number };
      err.status = 403;
      throw err;
    }
    return this.repoConfigRaw;
  }

  async getPrClosingIssues(prNumber: number): Promise<{ body: string; issueNumbers: number[] }> {
    return this.prClosing.get(prNumber) ?? { body: "", issueNumbers: [] };
  }

  async findOpenPrsByCommit(sha: string): Promise<number[]> {
    this.calls.findOpenPrsByCommit.push(sha);
    return this.commitPrs.get(sha) ?? [];
  }

  async getIssueCompetingPrs(
    issueNumber: number,
  ): Promise<{ issueCreatedAt: string; prNumbers: number[] }> {
    return (
      this.issues.get(issueNumber) ?? {
        issueCreatedAt: "2026-12-01T00:00:00Z",
        prNumbers: [],
      }
    );
  }

  async getPullRequestSnapshot(prNumber: number): Promise<PullRequestRaw> {
    const pr = this.prs.get(prNumber);
    if (!pr) throw new Error(`Missing fake PR #${prNumber}`);
    return pr;
  }

  async getPullRequestFiles(prNumber: number): Promise<{ files: DiffFile[]; truncated: boolean }> {
    return this.files.get(prNumber) ?? { files: [], truncated: false };
  }

  async getAuthorMergedPrCounts(logins: string[]): Promise<Map<string, MergedPrCount>> {
    this.calls.authorCountBatches.push([...logins]);
    if (this.failAuthorLookup) {
      throw new Error("Simulated search rate limit");
    }
    const out = new Map<string, MergedPrCount>();
    for (const login of logins) {
      out.set(login, this.authorCounts.get(login) ?? { kind: "exact", count: 0 });
    }
    return out;
  }

  async listIssueComments(
    issueNumber: number,
  ): Promise<{ comments: IssueComment[]; truncated: boolean }> {
    return {
      comments: [...(this.comments.get(issueNumber) ?? [])],
      truncated: this.commentsTruncated,
    };
  }

  async createIssueComment(issueNumber: number, body: string): Promise<void> {
    this.calls.created.push({ issueNumber, body });
    const list = this.comments.get(issueNumber) ?? [];
    list.push({
      id: this.nextCommentId++,
      body,
      authorLogin: this.actorLogin,
    });
    this.comments.set(issueNumber, list);
  }

  async updateIssueComment(commentId: number, body: string): Promise<void> {
    if (this.failUpdateIds.has(commentId)) {
      const err = new Error("Forbidden") as Error & { status?: number };
      err.status = 403;
      throw err;
    }
    this.calls.updated.push({ commentId, body });
    for (const list of this.comments.values()) {
      const target = list.find((c) => c.id === commentId);
      if (target) {
        target.body = body;
        return;
      }
    }
  }
}
