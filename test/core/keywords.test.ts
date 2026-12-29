import assert from "node:assert/strict";
import test from "node:test";
import { extractClosingIssueNumbers } from "../../src/core/keywords.ts";

const repo = { owner: "acme", repo: "widgets" };

test("extracts closing keywords case-insensitively and deduplicates", () => {
  const body = [
    "Fixes #12",
    "closes #7, resolves #12",
    "Fixed acme/widgets#99",
    "Also Closed ACME/Widgets#42.",
  ].join("\n");
  assert.deepEqual(extractClosingIssueNumbers(body, repo), [7, 12, 42, 99]);
});

test("ignores casual mentions, other repos, code fences, and HTML comments", () => {
  const body = [
    "Related to #1 and see #2",
    "Fixes other/repo#3",
    "<!-- Fixes #4 -->",
    "```md",
    "Closes #5",
    "```",
    "~~~",
    "Resolves #6",
    "~~~",
    "`Fixes #7`",
    "Actually fixes #8",
  ].join("\n");
  assert.deepEqual(extractClosingIssueNumbers(body, repo), [8]);
});

test("handles repeated keywords and colon separators safely", () => {
  const body = "Fix: #15 and fixes #15; resolves: acme/widgets#20";
  assert.deepEqual(extractClosingIssueNumbers(body, repo), [15, 20]);
});
