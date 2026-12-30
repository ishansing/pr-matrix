import type { DiffFile, MergedPrCount, PullRequestRaw } from "../core/types.ts";

export interface IssueComment {
  id: number;
  body: string;
  authorLogin: string;
}

export function getHttpStatus(err: unknown): number | null {
  if (typeof err === "object" && err !== null && "status" in err) {
    const status = (err as { status?: unknown }).status;
    return typeof status === "number" ? status : null;
  }
  return null;
}

export interface GitHubPort {
  getActorLogin(): Promise<string>;
  getRepoConfig(): Promise<string | null>;
  getPrClosingIssues(prNumber: number): Promise<{ body: string; issueNumbers: number[] }>;
  findOpenPrsByCommit(sha: string): Promise<number[]>;
  getIssueCompetingPrs(
    issueNumber: number,
  ): Promise<{ issueCreatedAt: string; prNumbers: number[] }>;
  getPullRequestSnapshot(prNumber: number): Promise<PullRequestRaw>;
  getPullRequestFiles(prNumber: number): Promise<{ files: DiffFile[]; truncated: boolean }>;
  getAuthorMergedPrCounts(logins: string[]): Promise<Map<string, MergedPrCount>>;
  listIssueComments(issueNumber: number): Promise<{ comments: IssueComment[]; truncated: boolean }>;
  createIssueComment(issueNumber: number, body: string): Promise<void>;
  updateIssueComment(commentId: number, body: string): Promise<void>;
}
