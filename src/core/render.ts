import type { MatrixResult, MatrixRow, MergedPrCount, RenderOptions } from "./types.ts";

const MAX_COMMENT_LENGTH = 60_000;
const DEFAULT_TITLE_MAX = 60;

export function formatMarker(issueNumber: number): string {
  return `<!-- pr-matrix:issue-${issueNumber} -->`;
}

export function sanitizeMarkdownCell(text: string, maxLength = DEFAULT_TITLE_MAX): string {
  // Break HTML comment closers before escaping angle brackets, and collapse line breaks/pipes.
  const singleLine = text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/-->/g, "- ->")
    .trim();
  const truncated =
    singleLine.length > maxLength
      ? `${singleLine.slice(0, Math.max(1, maxLength - 1))}…`
      : singleLine;
  return truncated
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "&#124;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function formatMergedCount(count: MergedPrCount): string {
  if (count.kind === "exact") return String(count.count);
  if (count.kind === "capped") return `≥${count.count}`;
  return "n/a";
}

function formatDiffCell(row: MatrixRow): string {
  const fileLabel = row.fileCount === 1 ? "1 file" : `${row.fileCount} files`;
  const parts = [`+${row.additions}/-${row.deletions} (${fileLabel})`];
  if (row.ignoredFileCount > 0) parts.push(`${row.ignoredFileCount} ignored`);
  if (row.filesTruncated) parts.push("truncated†");
  return parts.join(", ");
}

function shouldShowContainment(row: MatrixRow): boolean {
  const peer = row.nearestPeer;
  return peer !== null && peer.containment >= 0.8 && peer.containment - peer.similarity >= 0.25;
}

function formatPeerCell(row: MatrixRow): string {
  if (!row.nearestPeer) return "—";
  const pct = Math.round(row.nearestPeer.similarity * 100);
  const score = shouldShowContainment(row)
    ? `${pct}%, ${Math.round(row.nearestPeer.containment * 100)}% in`
    : `${pct}%`;
  const cluster = row.clusterId ? ` [${row.clusterId}]` : "";
  if (row.nearestPeer.partial) return `~#${row.nearestPeer.prNumber} (${score})*${cluster}`;
  return `#${row.nearestPeer.prNumber} (${score})${cluster}`;
}

function renderRow(row: MatrixRow, titleMax: number): string {
  const title = sanitizeMarkdownCell(row.title, titleMax);
  const prLink = `[#${row.number}](${row.url}) ${title}`;
  const author = sanitizeMarkdownCell(row.authorLogin, 40);
  const baseStatus = row.isDraft ? "draft" : "ready";
  const status = row.mergeable === "conflicting" ? `${baseStatus} (conflict)` : baseStatus;
  const merged = formatMergedCount(row.mergedPrCount);
  const tests = row.touchesTests ? "yes" : "no";
  const peer = formatPeerCell(row);
  return `| ${prLink} | ${status} | ${author} | ${merged} | ${formatDiffCell(row)} | ${tests} | ${row.ciStatus} | ${peer} | +${row.elapsedLabel} |`;
}

function buildBody(matrix: MatrixResult, visibleRows: MatrixRow[], titleMax: number): string {
  const marker = formatMarker(matrix.issueNumber);
  const omittedCount = matrix.rows.length - visibleRows.length;
  const header = [
    marker,
    `### Competing PR Matrix (${matrix.rows.length} open)`,
    "",
    "| PR | Status | Author | Merged PRs | Diff | Tests | CI | Nearest Match | Opened |",
    "| --- | --- | --- | ---: | --- | --- | --- | --- | ---: |",
  ];
  const tableRows = visibleRows.map((row) => renderRow(row, titleMax));

  const footer: string[] = [""];
  if (matrix.compareLinks.length > 0) {
    const links = matrix.compareLinks.map((l) => `[#${l.prA} vs #${l.prB}](${l.url})`).join(" · ");
    footer.push(`**Top candidate comparisons:** ${links}`);
  } else {
    footer.push("Fewer than 2 ready (non-draft) PRs available for direct comparison.");
  }

  const footnotes: string[] = [];
  if (visibleRows.some((r) => r.nearestPeer?.partial)) {
    footnotes.push("`*` Missing/truncated patch data; similarity uses file-path fallback.");
  }
  if (visibleRows.some(shouldShowContainment)) {
    footnotes.push("`% in` Share of this PR's diff lines contained within the matched PR.");
  }
  if (visibleRows.some((r) => r.clusterId !== null)) {
    footnotes.push("`CN` Near-duplicate cluster (≥80% exact diff similarity).");
  }
  if (visibleRows.some((r) => r.filesTruncated)) {
    footnotes.push("`†` GitHub caps `/files` at 3,000 files; diff metrics are truncated.");
  }
  if (visibleRows.some((r) => r.mergedPrCount.kind === "capped")) {
    footnotes.push("`≥N` Author merged PR count is capped or incomplete from GitHub search.");
  }
  if (omittedCount > 0) {
    footnotes.push(`${omittedCount} lower-ranked PR(s) omitted to stay within comment limits.`);
  }
  if (footnotes.length > 0) {
    footer.push("", ...footnotes);
  }

  footer.push("", "_Automated deterministic triage via `pr-matrix` (read/comment only)._");
  return [...header, ...tableRows, ...footer].join("\n");
}

export function renderMatrixComment(matrix: MatrixResult, opts: RenderOptions): string {
  const marker = formatMarker(matrix.issueNumber);

  if (matrix.rows.length < opts.minPrs) {
    const count = matrix.rows.length;
    const summary =
      count === 0
        ? "No open competing PRs are currently linked to this issue."
        : `Currently ${count} open competing PR linked to this issue (matrix displays when at least ${opts.minPrs} are open).`;
    const prBullet =
      count === 1 && matrix.rows[0]
        ? `\n\n- [#${matrix.rows[0].number}](${matrix.rows[0].url}) ${sanitizeMarkdownCell(matrix.rows[0].title)}`
        : "";
    return `${marker}\n### Competing PR Matrix\n\n${summary}${prBullet}\n\n_Automated deterministic triage via \`pr-matrix\` (read/comment only)._`;
  }

  let limit = Math.min(opts.maxRows, matrix.rows.length);
  let titleMax = DEFAULT_TITLE_MAX;
  let body = buildBody(matrix, matrix.rows.slice(0, limit), titleMax);

  while (body.length > MAX_COMMENT_LENGTH && (limit > 1 || titleMax > 12)) {
    if (titleMax > 24) {
      titleMax = Math.max(24, titleMax - 12);
    } else if (limit > 1) {
      limit--;
    } else {
      titleMax = 12;
    }
    body = buildBody(matrix, matrix.rows.slice(0, limit), titleMax);
  }

  return body;
}
