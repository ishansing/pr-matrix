import assert from "node:assert/strict";
import test from "node:test";
import { buildMatrix, formatElapsed, rollupCiStatus } from "../../src/core/matrix.ts";
import { formatMarker, renderMatrixComment, sanitizeMarkdownCell } from "../../src/core/render.ts";
import type { PullRequestWithData } from "../../src/core/types.ts";

const repo = { owner: "acme", repo: "widgets" };

function makePr(overrides: Partial<PullRequestWithData> & { number: number }): PullRequestWithData {
  return {
    title: `PR ${overrides.number}`,
    url: `https://github.com/acme/widgets/pull/${overrides.number}`,
    authorLogin: `user${overrides.number}`,
    isDraft: false,
    headSha: `sha${overrides.number}`,
    createdAt: "2026-12-01T01:00:00Z",
    checks: [{ kind: "check_run", status: "COMPLETED", conclusion: "SUCCESS" }],
    files: [
      { filename: "src/index.ts", additions: 5, deletions: 2, patch: "+const a = 1;" },
      { filename: "src/index.test.ts", additions: 4, deletions: 0, patch: "+test()" },
    ],
    filesTruncated: false,
    mergedPrCount: { kind: "exact", count: 3 },
    ...overrides,
  };
}

test("rollupCiStatus prioritizes failing > pending > passing > none", () => {
  assert.equal(rollupCiStatus([]), "none");
  assert.equal(
    rollupCiStatus([
      { kind: "check_run", status: "COMPLETED", conclusion: "SUCCESS" },
      { kind: "status_context", state: "FAILURE" },
    ]),
    "failing",
  );
  assert.equal(
    rollupCiStatus([
      { kind: "check_run", status: "COMPLETED", conclusion: "SUCCESS" },
      { kind: "check_run", status: "IN_PROGRESS", conclusion: null },
    ]),
    "pending",
  );
  assert.equal(
    rollupCiStatus([
      { kind: "check_run", status: "COMPLETED", conclusion: "NEUTRAL" },
      { kind: "status_context", state: "SUCCESS" },
    ]),
    "passing",
  );
});

test("formatElapsed handles minutes, hours, days, and clamps negative skew", () => {
  const base = "2026-12-01T00:00:00Z";
  assert.equal(formatElapsed(base, "2026-11-30T23:55:00Z"), "0m");
  assert.equal(formatElapsed(base, "2026-12-01T00:12:00Z"), "12m");
  assert.equal(formatElapsed(base, "2026-12-01T03:00:00Z"), "3h");
  assert.equal(formatElapsed(base, "2026-12-03T00:00:00Z"), "2d");
});

test("buildMatrix ranks deterministically and emits top-3 ready compare links", () => {
  const matrix = buildMatrix({
    repo,
    issueNumber: 42,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs: [
      makePr({ number: 1, isDraft: true, headSha: "draftsha" }),
      makePr({
        number: 2,
        checks: [{ kind: "check_run", status: "COMPLETED", conclusion: "FAILURE" }],
      }),
      makePr({
        number: 3,
        files: [{ filename: "src/index.ts", additions: 2, deletions: 0, patch: "+small" }],
        headSha: "sha3",
      }),
      makePr({
        number: 4,
        files: [
          { filename: "src/index.ts", additions: 10, deletions: 0, patch: "+big" },
          { filename: "src/index.test.ts", additions: 5, deletions: 0, patch: "+t" },
        ],
        headSha: "sha4",
      }),
      makePr({
        number: 5,
        files: [
          { filename: "src/index.ts", additions: 2, deletions: 0, patch: "+tiny" },
          { filename: "src/index.test.ts", additions: 1, deletions: 0, patch: "+t" },
          { filename: "package-lock.json", additions: 999, deletions: 500, patch: "+lock" },
        ],
        headSha: "sha5",
      }),
    ],
  });

  // Ready order: #5 (pass+tests+3), #4 (pass+tests+15), #3 (pass+no tests), #2 (fail), #1 (draft)
  assert.deepEqual(
    matrix.rows.map((r) => r.number),
    [5, 4, 3, 2, 1],
  );
  assert.equal(matrix.rows[0]?.additions, 3);
  assert.equal(matrix.rows[0]?.ignoredFileCount, 1);
  assert.equal(matrix.compareLinks.length, 3);
  assert.equal(matrix.compareLinks[0]?.url, "https://github.com/acme/widgets/compare/sha5...sha4");
});

test("renderMatrixComment sanitizes untrusted strings and preserves marker", () => {
  const maliciousTitle = "Fix | evil\n--> <script>alert(1)</script> [click](https://evil.example)";
  assert.doesNotMatch(sanitizeMarkdownCell(maliciousTitle), /-->|<script>|\n|\|/);

  const matrix = buildMatrix({
    repo,
    issueNumber: 7,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs: [
      makePr({
        number: 11,
        title: maliciousTitle,
        authorLogin: "dependabot[bot]",
        mergedPrCount: { kind: "capped", count: 1000 },
        filesTruncated: true,
        files: [{ filename: "src/bin.dat", additions: 1, deletions: 0 }],
      }),
      makePr({ number: 12, mergedPrCount: { kind: "unavailable" } }),
    ],
  });

  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 30 });
  assert.ok(body.startsWith(`${formatMarker(7)}\n`));
  assert.doesNotMatch(body, /<script>/);
  assert.equal((body.match(/-->/g) ?? []).length, 1); // only our opening marker comment closes
  assert.ok(body.includes("dependabot\\[bot\\]"));
  assert.ok(body.includes("≥1000"));
  assert.ok(body.includes("n/a"));
  assert.ok(body.includes("1 file"));
  assert.ok(body.includes("3,000"));
  assert.ok(body.includes("file-path fallback"));
});

test("renderMatrixComment shows fallback note when fewer than 2 ready PRs exist", () => {
  const matrix = buildMatrix({
    repo,
    issueNumber: 8,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs: [makePr({ number: 1, isDraft: true }), makePr({ number: 2, isDraft: false })],
  });
  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 30 });
  assert.match(body, /Fewer than 2 ready/i);
  assert.doesNotMatch(body, /\/compare\//);
});

test("renderMatrixComment enforces maxRows and 60,000 char ceiling with 100 PRs", () => {
  const longTitle = "A".repeat(2000);
  const prs = Array.from({ length: 100 }, (_, i) =>
    makePr({ number: i + 1, title: `${longTitle}-${i}` }),
  );
  const matrix = buildMatrix({
    repo,
    issueNumber: 9,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs,
  });

  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 30 });
  assert.ok(body.length <= 60_000);
  assert.match(body, /omitted/i);
});

test("renderMatrixComment renders concise below-threshold summary with no stale table rows", () => {
  const matrix = buildMatrix({
    repo,
    issueNumber: 10,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs: [makePr({ number: 99 })],
  });
  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 30 });
  assert.ok(body.startsWith(`${formatMarker(10)}\n`));
  assert.match(body, /1 open competing PR/);
  assert.doesNotMatch(body, /\| PR \| Status \|/);
});

test("renderMatrixComment displays cluster badges and subset containment footnotes only when triggered", () => {
  const matrix = buildMatrix({
    repo,
    issueNumber: 11,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs: [
      makePr({
        number: 1,
        files: [{ filename: "src/x.ts", additions: 1, deletions: 0, patch: "+same" }],
      }),
      makePr({
        number: 2,
        files: [{ filename: "src/x.ts", additions: 1, deletions: 0, patch: "+same" }],
      }),
      makePr({
        number: 3,
        files: [{ filename: "src/y.ts", additions: 1, deletions: 0, patch: "+part" }],
      }),
      makePr({
        number: 4,
        files: [
          {
            filename: "src/y.ts",
            additions: 5,
            deletions: 0,
            patch: "+part\n+more1\n+more2\n+more3\n+more4",
          },
        ],
      }),
    ],
  });

  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 30 });
  assert.ok(body.includes("[C1]"));
  assert.ok(body.includes("100% in"));
  assert.match(body, /Near-duplicate cluster/);
  assert.match(body, /contained within the matched PR/);
});

test("buildMatrix ranks conflicting ready PRs after mergeable/unknown and renders conflict tag", () => {
  const matrix = buildMatrix({
    repo,
    issueNumber: 12,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs: [
      makePr({ number: 1, mergeable: "conflicting" }),
      makePr({ number: 2, mergeable: "unknown" }),
      makePr({ number: 3, mergeable: "mergeable" }),
    ],
  });

  // #2 (unknown) and #3 (mergeable) tie neutrally -> ordered by PR number (#2, #3); #1 (conflicting) last.
  assert.deepEqual(
    matrix.rows.map((r) => r.number),
    [2, 3, 1],
  );
  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 30 });
  assert.match(body, /ready \(conflict\)/);
});

test("renderMatrixComment omits details block when there are no clusters or omitted rows", () => {
  const matrix = buildMatrix({
    repo,
    issueNumber: 14,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs: [
      makePr({
        number: 1,
        files: [{ filename: "src/a.ts", additions: 1, deletions: 0, patch: "+a" }],
      }),
      makePr({
        number: 2,
        files: [{ filename: "src/b.ts", additions: 1, deletions: 0, patch: "+b" }],
      }),
    ],
  });
  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 30 });
  assert.doesNotMatch(body, /<details>/);
});

test("renderMatrixComment includes CN footnote when clusters exist only in omitted rows", () => {
  const prs = [
    makePr({
      number: 1,
      files: [{ filename: "src/a.ts", additions: 1, deletions: 0, patch: "+a" }],
    }),
    makePr({
      number: 2,
      files: [{ filename: "src/b.ts", additions: 1, deletions: 0, patch: "+b" }],
    }),
    makePr({
      number: 3,
      files: [{ filename: "src/dup.ts", additions: 1, deletions: 0, patch: "+dup" }],
    }),
    makePr({
      number: 4,
      files: [{ filename: "src/dup.ts", additions: 1, deletions: 0, patch: "+dup" }],
    }),
  ];
  const matrix = buildMatrix({
    repo,
    issueNumber: 15,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs,
  });
  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 2 });
  assert.match(body, /\*\*C1:\*\* #3, #4/);
  assert.match(body, /`CN` Near-duplicate cluster/);
});

test("renderMatrixComment renders collapsible details for clusters and omitted PRs", () => {
  const prs = [
    makePr({
      number: 1,
      files: [{ filename: "src/dup.ts", additions: 1, deletions: 0, patch: "+dup" }],
    }),
    makePr({
      number: 2,
      files: [{ filename: "src/dup.ts", additions: 1, deletions: 0, patch: "+dup" }],
    }),
    makePr({
      number: 3,
      files: [{ filename: "src/a.ts", additions: 1, deletions: 0, patch: "+a" }],
    }),
    makePr({
      number: 4,
      files: [{ filename: "src/b.ts", additions: 1, deletions: 0, patch: "+b" }],
    }),
  ];
  const matrix = buildMatrix({
    repo,
    issueNumber: 13,
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prs,
  });

  const body = renderMatrixComment(matrix, { minPrs: 2, maxRows: 2 });
  assert.match(body, /<details>/);
  assert.match(body, /<summary>Additional details<\/summary>/);
  assert.match(body, /\*\*C1:\*\* #1, #2/);
  assert.match(body, /Omitted PRs:/);
  assert.match(body, /\[#3\]/);
  assert.match(body, /\[#4\]/);
  assert.match(body, /<\/details>/);
});
