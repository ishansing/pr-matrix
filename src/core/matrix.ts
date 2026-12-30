import {
  assignDuplicateClusters,
  computePairwiseSimilarity,
  isIgnoredFile,
  isTestFile,
} from "./diff.ts";
import type {
  CheckItem,
  CiStatus,
  CompareLink,
  MatrixInput,
  MatrixResult,
  MatrixRow,
} from "./types.ts";

const CI_RANK: Record<CiStatus, number> = {
  passing: 0,
  pending: 1,
  none: 2,
  failing: 3,
};

const FAILING_STATES = new Set([
  "FAILURE",
  "TIMED_OUT",
  "CANCELLED",
  "ACTION_REQUIRED",
  "ERROR",
  "STARTUP_FAILURE",
]);

const PENDING_STATES = new Set([
  "QUEUED",
  "IN_PROGRESS",
  "PENDING",
  "EXPECTED",
  "WAITING",
  "REQUESTED",
]);

const PASSING_STATES = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

export function rollupCiStatus(checks: CheckItem[]): CiStatus {
  if (checks.length === 0) return "none";

  let hasPending = false;
  let hasPassing = false;

  for (const check of checks) {
    if (check.kind === "check_run") {
      const status = (check.status ?? "").toUpperCase();
      const conclusion = (check.conclusion ?? "").toUpperCase();
      if (FAILING_STATES.has(conclusion)) return "failing";
      if (status !== "COMPLETED" || PENDING_STATES.has(status)) {
        hasPending = true;
      } else if (PASSING_STATES.has(conclusion)) {
        hasPassing = true;
      }
    } else {
      const state = (check.state ?? "").toUpperCase();
      if (FAILING_STATES.has(state)) return "failing";
      if (PENDING_STATES.has(state)) hasPending = true;
      else if (PASSING_STATES.has(state)) hasPassing = true;
    }
  }

  if (hasPending) return "pending";
  if (hasPassing) return "passing";
  return "none";
}

export function formatElapsed(issueCreatedAt: string, prCreatedAt: string): string {
  const issueMs = Date.parse(issueCreatedAt);
  const prMs = Date.parse(prCreatedAt);
  if (Number.isNaN(issueMs) || Number.isNaN(prMs)) return "0m";
  const minutes = Math.max(0, Math.floor((prMs - issueMs) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function compareRows(a: MatrixRow, b: MatrixRow): number {
  if (a.isDraft !== b.isDraft) return a.isDraft ? 1 : -1;
  const aConflict = a.mergeable === "conflicting";
  const bConflict = b.mergeable === "conflicting";
  if (aConflict !== bConflict) return aConflict ? 1 : -1;
  const ciDiff = CI_RANK[a.ciStatus] - CI_RANK[b.ciStatus];
  if (ciDiff !== 0) return ciDiff;
  if (a.touchesTests !== b.touchesTests) return a.touchesTests ? -1 : 1;
  const sizeDiff = a.additions + a.deletions - (b.additions + b.deletions);
  if (sizeDiff !== 0) return sizeDiff;
  const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (!Number.isNaN(timeDiff) && timeDiff !== 0) return timeDiff;
  return a.number - b.number;
}

export function buildMatrix(input: MatrixInput): MatrixResult {
  const ignorePaths = input.config?.ignorePaths ?? [];
  const testPaths = input.config?.testPaths ?? [];
  const similarityInput = input.prs.map((pr) => ({ number: pr.number, files: pr.files }));
  const similarityByPr = computePairwiseSimilarity(similarityInput, ignorePaths);
  const clusterByPr = assignDuplicateClusters(similarityInput, undefined, ignorePaths);

  const rows: MatrixRow[] = input.prs.map((pr) => {
    let additions = 0;
    let deletions = 0;
    let fileCount = 0;
    let ignoredFileCount = 0;
    let touchesTests = false;

    for (const file of pr.files) {
      if (isIgnoredFile(file.filename, ignorePaths)) {
        ignoredFileCount++;
        continue;
      }
      fileCount++;
      additions += file.additions;
      deletions += file.deletions;
      if (!touchesTests && isTestFile(file.filename, testPaths)) {
        touchesTests = true;
      }
    }

    return {
      number: pr.number,
      title: pr.title,
      url: pr.url,
      authorLogin: pr.authorLogin,
      isDraft: pr.isDraft,
      mergeable: pr.mergeable ?? "unknown",
      headSha: pr.headSha,
      createdAt: pr.createdAt,
      elapsedLabel: formatElapsed(input.issueCreatedAt, pr.createdAt),
      additions,
      deletions,
      fileCount,
      ignoredFileCount,
      filesTruncated: pr.filesTruncated,
      touchesTests,
      ciStatus: rollupCiStatus(pr.checks),
      mergedPrCount: pr.mergedPrCount,
      nearestPeer: similarityByPr.get(pr.number) ?? null,
      clusterId: clusterByPr.get(pr.number) ?? null,
    };
  });

  rows.sort(compareRows);

  const readyRows = rows.filter((row) => !row.isDraft);
  const topCandidates = readyRows.slice(0, 3);
  const compareLinks: CompareLink[] = [];
  for (let i = 0; i < topCandidates.length; i++) {
    for (let j = i + 1; j < topCandidates.length; j++) {
      const a = topCandidates[i];
      const b = topCandidates[j];
      if (!a || !b) continue;
      compareLinks.push({
        prA: a.number,
        prB: b.number,
        url: `https://github.com/${input.repo.owner}/${input.repo.repo}/compare/${a.headSha}...${b.headSha}`,
      });
    }
  }

  return {
    repo: input.repo,
    issueNumber: input.issueNumber,
    rows,
    compareLinks,
    readyCount: readyRows.length,
  };
}
