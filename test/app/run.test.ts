import assert from "node:assert/strict";
import test from "node:test";
import { parseActionInputs } from "../../src/app/events.ts";
import { runPrMatrix } from "../../src/app/run.ts";
import { formatMarker } from "../../src/core/render.ts";
import { FakeGitHubAdapter } from "./fake-github.ts";

const config = parseActionInputs({
  "INPUT_GITHUB-TOKEN": "ghs_test",
  GITHUB_REPOSITORY: "acme/widgets",
});

function seedTwoPrs(gh: FakeGitHubAdapter, issueNumber = 42): void {
  gh.issues.set(issueNumber, {
    issueCreatedAt: "2026-12-01T00:00:00Z",
    prNumbers: [10, 11],
  });
  gh.prs.set(10, {
    number: 10,
    title: "Fix A",
    url: "https://github.com/acme/widgets/pull/10",
    authorLogin: "alice",
    isDraft: false,
    headSha: "sha10",
    createdAt: "2026-12-01T01:00:00Z",
    checks: [{ kind: "check_run", status: "COMPLETED", conclusion: "SUCCESS" }],
  });
  gh.prs.set(11, {
    number: 11,
    title: "Fix B",
    url: "https://github.com/acme/widgets/pull/11",
    authorLogin: "alice",
    isDraft: false,
    headSha: "sha11",
    createdAt: "2026-12-01T02:00:00Z",
    checks: [{ kind: "check_run", status: "COMPLETED", conclusion: "SUCCESS" }],
  });
  gh.files.set(10, {
    files: [{ filename: "src/a.ts", additions: 2, deletions: 1, patch: "+a" }],
    truncated: false,
  });
  gh.files.set(11, {
    files: [{ filename: "src/a.ts", additions: 3, deletions: 1, patch: "+a\n+b" }],
    truncated: false,
  });
  gh.authorCounts.set("alice", { kind: "exact", count: 5 });
}

test("creates comment once, skips identical PATCH, and deduplicates author lookups", async () => {
  const gh = new FakeGitHubAdapter();
  seedTwoPrs(gh);

  const first = await runPrMatrix(config, { kind: "issue", issueNumber: 42 }, gh);
  assert.equal(first.created, 1);
  assert.equal(first.updated, 0);
  assert.deepEqual(gh.calls.authorCountBatches, [["alice"]]);

  const second = await runPrMatrix(config, { kind: "issue", issueNumber: 42 }, gh);
  assert.equal(second.created, 0);
  assert.equal(second.updated, 0);
  assert.equal(second.unchanged, 1);
});

test("ignores spoofed user and third-party bot marker comments and avoids duplicate POST on actor 403", async () => {
  const gh = new FakeGitHubAdapter();
  seedTwoPrs(gh);
  gh.comments.set(42, [
    {
      id: 1,
      body: `${formatMarker(42)}\nspoofed`,
      authorLogin: "attacker",
    },
    {
      id: 2,
      body: `${formatMarker(42)}\nquoted by renovate`,
      authorLogin: "renovate[bot]",
    },
  ]);

  const res = await runPrMatrix(config, { kind: "issue", issueNumber: 42 }, gh);
  assert.equal(res.created, 1);
  assert.equal(res.updated, 0);
  assert.ok(res.warnings.some((w) => /ignoring/i.test(w)));

  // Second run must update our own comment, NOT re-select renovate[bot]'s lower-ID comment.
  const second = await runPrMatrix(config, { kind: "issue", issueNumber: 42 }, gh);
  assert.equal(second.created, 0);
  assert.equal(second.updated, 0);
  assert.equal(second.unchanged, 1);

  // If actor-owned comment returns 403, try next actor comment instead of creating duplicates.
  const gh2 = new FakeGitHubAdapter();
  seedTwoPrs(gh2);
  gh2.comments.set(42, [
    {
      id: 2,
      body: `${formatMarker(42)}\nold locked`,
      authorLogin: "github-actions[bot]",
    },
    {
      id: 3,
      body: `${formatMarker(42)}\nwritable newer`,
      authorLogin: "github-actions[bot]",
    },
  ]);
  gh2.failUpdateIds.add(2);

  const res2 = await runPrMatrix(config, { kind: "issue", issueNumber: 42 }, gh2);
  assert.equal(res2.created, 0);
  assert.equal(res2.updated, 1);
  assert.equal(gh2.calls.updated[0]?.commentId, 3);

  // When ALL actor-owned comments return 403, warn and do NOT spam a new duplicate comment.
  const gh3 = new FakeGitHubAdapter();
  seedTwoPrs(gh3);
  gh3.comments.set(42, [
    {
      id: 5,
      body: `${formatMarker(42)}\nlocked`,
      authorLogin: "github-actions[bot]",
    },
  ]);
  gh3.failUpdateIds.add(5);

  const res3 = await runPrMatrix(config, { kind: "issue", issueNumber: 42 }, gh3);
  assert.equal(res3.created, 0);
  assert.equal(res3.updated, 0);
  assert.ok(res3.warnings.some((w) => /403|forbidden/i.test(w)));
});

test("updates existing comment in place below threshold and does nothing when none exists", async () => {
  const gh = new FakeGitHubAdapter();
  gh.issues.set(42, { issueCreatedAt: "2026-12-01T00:00:00Z", prNumbers: [10] });
  gh.prs.set(10, {
    number: 10,
    title: "Only PR",
    url: "https://github.com/acme/widgets/pull/10",
    authorLogin: "ghost",
    isDraft: false,
    headSha: "sha10",
    createdAt: "2026-12-01T01:00:00Z",
    checks: [],
  });

  const none = await runPrMatrix(config, { kind: "issue", issueNumber: 42 }, gh);
  assert.equal(none.created, 0);
  assert.equal(none.updated, 0);
  assert.equal(none.skippedBelowThreshold, 1);

  gh.comments.set(42, [
    {
      id: 50,
      body: `${formatMarker(42)}\nstale matrix`,
      authorLogin: "github-actions[bot]",
    },
  ]);
  const updated = await runPrMatrix(config, { kind: "issue", issueNumber: 42 }, gh);
  assert.equal(updated.updated, 1);
  assert.match(gh.comments.get(42)?.[0]?.body ?? "", /1 open competing PR/);
});

test("resolves edited previousBody, workflow_run empty pull_requests fallback, and caps affected issues at 10", async () => {
  const gh = new FakeGitHubAdapter();
  seedTwoPrs(gh, 12);
  gh.commitPrs.set("forksha", [99]);
  gh.prClosing.set(99, { body: "Fixes #12", issueNumbers: [] });

  const wf = await runPrMatrix(
    config,
    { kind: "workflow_run", headSha: "forksha", prNumbers: [] },
    gh,
  );
  assert.deepEqual(gh.calls.findOpenPrsByCommit, ["forksha"]);
  assert.equal(wf.created, 1);

  // edited body removing Fixes #99 while listing 15 issues caps at 10 but prioritizes #99
  const manyFixes = Array.from({ length: 15 }, (_, i) => `Fixes #${i + 1}`).join(" ");
  gh.prClosing.set(55, { body: manyFixes, issueNumbers: [] });
  seedTwoPrs(gh, 99);
  const capped = await runPrMatrix(
    config,
    { kind: "pull_request", prNumber: 55, body: manyFixes, previousBody: "Fixes #99" },
    gh,
  );
  assert.equal(capped.issuesProcessed, 10);
  assert.equal(gh.comments.has(99), true); // unlinked issue #99 must NOT be dropped by cap
  assert.ok(capped.warnings.some((w) => /cap/i.test(w)));
});

test("skips a failing PR fetch without aborting healthy competing PRs", async () => {
  const gh = new FakeGitHubAdapter();
  seedTwoPrs(gh, 60);
  const issue = gh.issues.get(60);
  if (issue) issue.prNumbers.push(999); // missing PR snapshot -> throws

  const res = await runPrMatrix(config, { kind: "issue", issueNumber: 60 }, gh);
  assert.equal(res.created, 1);
  assert.ok(res.warnings.some((w) => /#999/.test(w)));
  assert.match(gh.comments.get(60)?.[0]?.body ?? "", /Competing PR Matrix \(2 open\)/);
});

test("skips ghost author lookup and degrades search errors to unavailable", async () => {
  const gh = new FakeGitHubAdapter();
  seedTwoPrs(gh, 77);
  const pr10 = gh.prs.get(10);
  if (pr10) pr10.authorLogin = "ghost";
  gh.failAuthorLookup = true;

  const res = await runPrMatrix(config, { kind: "issue", issueNumber: 77 }, gh);
  assert.equal(res.created, 1);
  assert.ok(res.warnings.some((w) => /author merged PR count/i.test(w)));
  const body = gh.comments.get(77)?.[0]?.body ?? "";
  assert.ok(body.includes("n/a"));
});

test("bounds concurrent PR snapshot fetches to at most 5 in flight", async () => {
  const gh = new FakeGitHubAdapter();
  const prNumbers = Array.from({ length: 12 }, (_, i) => i + 1);
  gh.issues.set(88, { issueCreatedAt: "2026-12-01T00:00:00Z", prNumbers });
  for (const num of prNumbers) {
    gh.prs.set(num, {
      number: num,
      title: `PR ${num}`,
      url: `https://github.com/acme/widgets/pull/${num}`,
      authorLogin: "alice",
      isDraft: false,
      headSha: `sha${num}`,
      createdAt: "2026-12-01T01:00:00Z",
      checks: [],
    });
    gh.files.set(num, { files: [], truncated: false });
  }

  let active = 0;
  let maxActive = 0;
  const orig = gh.getPullRequestSnapshot.bind(gh);
  gh.getPullRequestSnapshot = async (n) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 5));
    try {
      return await orig(n);
    } finally {
      active--;
    }
  };

  await runPrMatrix(config, { kind: "issue", issueNumber: 88 }, gh);
  assert.ok(maxActive <= 5, `expected maxActive <= 5, got ${maxActive}`);
});

test("applies .github/pr-matrix.json config and degrades cleanly on 403", async () => {
  const gh = new FakeGitHubAdapter();
  seedTwoPrs(gh, 90);
  gh.files.set(10, {
    files: [
      { filename: "src/a.ts", additions: 2, deletions: 0, patch: "+a" },
      { filename: "gen/api.pb.go", additions: 500, deletions: 0, patch: "+big" },
      { filename: "e2e/smoke.ts", additions: 1, deletions: 0, patch: "+ok" },
    ],
    truncated: false,
  });
  gh.repoConfigRaw = JSON.stringify({
    ignorePaths: ["gen/**"],
    testPaths: ["e2e/**"],
    minPrs: 2,
  });

  const res = await runPrMatrix(config, { kind: "issue", issueNumber: 90 }, gh);
  assert.equal(res.created, 1);
  const body = gh.comments.get(90)?.[0]?.body ?? "";
  assert.ok(body.includes("1 ignored"));
  assert.ok(body.includes("| yes |"));

  // 403 reading repo config falls back to defaults with warning
  const gh2 = new FakeGitHubAdapter();
  seedTwoPrs(gh2, 91);
  gh2.failRepoConfig = true;
  const res2 = await runPrMatrix(config, { kind: "issue", issueNumber: 91 }, gh2);
  assert.equal(res2.created, 1);
  assert.ok(res2.warnings.some((w) => /pr-matrix\.json/i.test(w)));
});
