import assert from "node:assert/strict";
import test from "node:test";
import { computePairwiseSimilarity, isIgnoredFile, isTestFile } from "../../src/core/diff.ts";

test("isIgnoredFile filters lockfiles and generated assets", () => {
  assert.equal(isIgnoredFile("package-lock.json"), true);
  assert.equal(isIgnoredFile("sub/pnpm-lock.yaml"), true);
  assert.equal(isIgnoredFile("go.sum"), true);
  assert.equal(isIgnoredFile("dist/index.js"), true);
  assert.equal(isIgnoredFile("web/app.min.js"), true);
  assert.equal(isIgnoredFile("src/__snapshots__/card.snap"), true);
  assert.equal(isIgnoredFile("src/core/diff.ts"), false);
});

test("isTestFile detects common test paths case-insensitively", () => {
  assert.equal(isTestFile("src/foo.test.ts"), true);
  assert.equal(isTestFile("src/foo.spec.js"), true);
  assert.equal(isTestFile("src/__tests__/bar.ts"), true);
  assert.equal(isTestFile("tests/integration.py"), true);
  assert.equal(isTestFile("test/smoke.mjs"), true);
  assert.equal(isTestFile("pkg/handler_test.go"), true);
  assert.equal(isTestFile("py/test_parser.py"), true);
  assert.equal(isTestFile("py/parser_test.py"), true);
  assert.equal(isTestFile("src/WidgetTest.java"), true);
  assert.equal(isTestFile("spec/widget_spec.rb"), true);
  assert.equal(isTestFile("src/widget.ts"), false);
  assert.equal(isTestFile("src/contest.ts"), false);
});

test("identical normalized added/removed lines score 100% regardless of whitespace/context", () => {
  const sim = computePairwiseSimilarity([
    {
      number: 1,
      files: [
        {
          filename: "src/a.ts",
          additions: 1,
          deletions: 1,
          patch: "@@ -1,3 +1,3 @@\n context1\n-return   null;\n+return 42;\n context2",
        },
      ],
    },
    {
      number: 2,
      files: [
        {
          filename: "src/a.ts",
          additions: 1,
          deletions: 1,
          patch: "@@ -9,3 +9,3 @@\n other\n-return null;\n+return   42;\n end",
        },
      ],
    },
  ]);

  assert.deepEqual(sim.get(1), { prNumber: 2, similarity: 1, partial: false });
  assert.deepEqual(sim.get(2), { prNumber: 1, similarity: 1, partial: false });
});

test("lockfile overlap alone scores 0% and identical lines in different files do not collide", () => {
  const sim = computePairwiseSimilarity([
    {
      number: 10,
      files: [
        { filename: "package-lock.json", additions: 50, deletions: 10, patch: "+dep-a" },
        { filename: "src/a.ts", additions: 1, deletions: 0, patch: "+return null;" },
      ],
    },
    {
      number: 11,
      files: [
        { filename: "package-lock.json", additions: 50, deletions: 10, patch: "+dep-a" },
        { filename: "src/b.ts", additions: 1, deletions: 0, patch: "+return null;" },
      ],
    },
  ]);

  assert.deepEqual(sim.get(10), { prNumber: 11, similarity: 0, partial: false });
});

test("missing patch falls back to file-path Jaccard marked partial and tie-breaks by lower PR number", () => {
  const sim = computePairwiseSimilarity([
    {
      number: 30,
      files: [
        { filename: "src/a.ts", additions: 10, deletions: 0 },
        { filename: "src/b.ts", additions: 2, deletions: 0, patch: "+x" },
      ],
    },
    {
      number: 20,
      files: [{ filename: "src/a.ts", additions: 1, deletions: 0, patch: "+y" }],
    },
    {
      number: 10,
      files: [{ filename: "src/a.ts", additions: 1, deletions: 0, patch: "+z" }],
    },
  ]);

  assert.deepEqual(sim.get(30), { prNumber: 10, similarity: 0.5, partial: true });
  assert.deepEqual(sim.get(10), { prNumber: 30, similarity: 0.5, partial: true });
});

test("single PR has null nearest peer", () => {
  const sim = computePairwiseSimilarity([
    { number: 5, files: [{ filename: "src/a.ts", additions: 1, deletions: 0, patch: "+a" }] },
  ]);
  assert.equal(sim.get(5), null);
});
