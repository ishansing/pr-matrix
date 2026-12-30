export const GHOST_LOGIN = "ghost";

export interface RepoRef {
  owner: string;
  repo: string;
}

export type CiStatus = "passing" | "failing" | "pending" | "none";
export type MergeableState = "mergeable" | "conflicting" | "unknown";

export interface CheckItem {
  kind: "check_run" | "status_context";
  status?: string | null;
  conclusion?: string | null;
  state?: string | null;
}

export interface DiffFile {
  filename: string;
  additions: number;
  deletions: number;
  patch?: string;
}

export type MergedPrCount =
  { kind: "exact"; count: number } | { kind: "capped"; count: number } | { kind: "unavailable" };

export interface PullRequestRaw {
  number: number;
  title: string;
  url: string;
  authorLogin: string;
  isDraft: boolean;
  mergeable?: MergeableState;
  headSha: string;
  createdAt: string;
  checks: CheckItem[];
}

export interface PullRequestWithData extends PullRequestRaw {
  files: DiffFile[];
  filesTruncated: boolean;
  mergedPrCount: MergedPrCount;
}

export interface NearestPeer {
  prNumber: number;
  similarity: number;
  containment: number;
  partial: boolean;
}

export interface MatrixRow {
  number: number;
  title: string;
  url: string;
  authorLogin: string;
  isDraft: boolean;
  mergeable: MergeableState;
  headSha: string;
  createdAt: string;
  elapsedLabel: string;
  additions: number;
  deletions: number;
  fileCount: number;
  ignoredFileCount: number;
  filesTruncated: boolean;
  touchesTests: boolean;
  ciStatus: CiStatus;
  mergedPrCount: MergedPrCount;
  nearestPeer: NearestPeer | null;
  clusterId: string | null;
}

export interface CompareLink {
  prA: number;
  prB: number;
  url: string;
}

export interface RepoConfig {
  ignorePaths: string[];
  testPaths: string[];
  minPrs?: number;
  maxRows?: number;
}

export interface MatrixInput {
  repo: RepoRef;
  issueNumber: number;
  issueCreatedAt: string;
  prs: PullRequestWithData[];
  config?: Pick<RepoConfig, "ignorePaths" | "testPaths">;
}

export interface MatrixResult {
  repo: RepoRef;
  issueNumber: number;
  rows: MatrixRow[];
  compareLinks: CompareLink[];
  readyCount: number;
}

export interface RenderOptions {
  minPrs: number;
  maxRows: number;
}
