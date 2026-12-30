import assert from "node:assert/strict";
import test from "node:test";
import { OctokitAdapter, type OctokitLike } from "../../src/github/octokit-adapter.ts";

const repo = { owner: "acme", repo: "widgets" };

function createMockOctokit(handlers: Partial<OctokitLike>): OctokitLike {
  return {
    graphql: handlers.graphql ?? (async () => ({})),
    request: handlers.request ?? (async () => ({ data: [], headers: {} })),
  };
}

test("getIssueCompetingPrs unions paginated closing refs and same-repo closing-keyword cross-refs", async () => {
  const cursors: string[] = [];
  const octokit = createMockOctokit({
    graphql: async (query, vars) => {
      if (query.includes("closedByPullRequestsReferences")) {
        const cursor = typeof vars?.cursor === "string" ? vars.cursor : "first";
        cursors.push(`closing:${cursor}`);
        if (cursor === "first") {
          return {
            repository: {
              issue: {
                createdAt: "2026-12-01T00:00:00Z",
                closedByPullRequestsReferences: {
                  nodes: [{ number: 10 }],
                  pageInfo: { hasNextPage: true, endCursor: "c2" },
                },
              },
            },
          };
        }
        return {
          repository: {
            issue: {
              createdAt: "2026-12-01T00:00:00Z",
              closedByPullRequestsReferences: {
                nodes: [{ number: 11 }],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        };
      }
      // CROSS_REFERENCED_EVENT query
      return {
        repository: {
          issue: {
            timelineItems: {
              nodes: [
                {
                  isCrossRepository: false,
                  source: {
                    __typename: "PullRequest",
                    number: 12,
                    state: "OPEN",
                    body: "Fixes #42 on release branch",
                  },
                },
                {
                  isCrossRepository: false,
                  source: {
                    __typename: "PullRequest",
                    number: 13,
                    state: "OPEN",
                    body: "Related to #42",
                  },
                },
                {
                  isCrossRepository: false,
                  source: {
                    __typename: "PullRequest",
                    number: 14,
                    state: "CLOSED",
                    body: "Fixes #42",
                  },
                },
                {
                  isCrossRepository: true,
                  source: {
                    __typename: "PullRequest",
                    number: 15,
                    state: "OPEN",
                    body: "Fixes #42",
                  },
                },
                {
                  isCrossRepository: false,
                  source: {
                    __typename: "PullRequest",
                    number: 10,
                    state: "OPEN",
                    body: "Fixes #42",
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      };
    },
  });

  const adapter = new OctokitAdapter(octokit, repo);
  const res = await adapter.getIssueCompetingPrs(42);
  assert.equal(res.issueCreatedAt, "2026-12-01T00:00:00Z");
  assert.deepEqual(res.prNumbers, [10, 11, 12]);
  assert.deepEqual(cursors, ["closing:first", "closing:c2"]);
});

test("getPullRequestSnapshot paginates statusCheckRollup contexts across pages", async () => {
  const cursors: string[] = [];
  const octokit = createMockOctokit({
    graphql: async (_query, vars) => {
      const cursor = typeof vars?.cursor === "string" ? vars.cursor : "first";
      cursors.push(cursor);
      return {
        repository: {
          pullRequest: {
            number: 10,
            title: "Fix bug",
            url: "https://github.com/acme/widgets/pull/10",
            isDraft: false,
            mergeable: "CONFLICTING",
            headRefOid: "deadbeef",
            createdAt: "2026-12-01T01:00:00Z",
            author: { login: "alice" },
            commits: {
              nodes: [
                {
                  commit: {
                    statusCheckRollup: {
                      contexts:
                        cursor === "first"
                          ? {
                              nodes: [
                                {
                                  __typename: "CheckRun",
                                  status: "COMPLETED",
                                  conclusion: "SUCCESS",
                                },
                              ],
                              pageInfo: { hasNextPage: true, endCursor: "chk2" },
                            }
                          : {
                              nodes: [{ __typename: "StatusContext", state: "FAILURE" }],
                              pageInfo: { hasNextPage: false, endCursor: null },
                            },
                    },
                  },
                },
              ],
            },
          },
        },
      };
    },
  });

  const adapter = new OctokitAdapter(octokit, repo);
  const snap = await adapter.getPullRequestSnapshot(10);
  assert.equal(snap.authorLogin, "alice");
  assert.equal(snap.headSha, "deadbeef");
  assert.equal(snap.mergeable, "conflicting");
  assert.deepEqual(cursors, ["first", "chk2"]);
  assert.deepEqual(snap.checks, [
    { kind: "check_run", status: "COMPLETED", conclusion: "SUCCESS" },
    { kind: "status_context", state: "FAILURE" },
  ]);
});

test("findOpenPrsByCommit paginates beyond page 1 and getActorLogin falls back on 403", async () => {
  let commitCalls = 0;
  const octokit = createMockOctokit({
    request: async (route) => {
      if (route === "GET /user") {
        const err = new Error("Resource not accessible by integration") as Error & {
          status?: number;
        };
        err.status = 403;
        throw err;
      }
      commitCalls++;
      if (commitCalls === 1) {
        return {
          data: Array.from({ length: 100 }, (_, i) => ({ number: i + 1, state: "closed" })),
        };
      }
      return { data: [{ number: 101, state: "open" }] };
    },
  });

  const adapter = new OctokitAdapter(octokit, repo);
  assert.equal(await adapter.getActorLogin(), "github-actions[bot]");
  assert.deepEqual(await adapter.findOpenPrsByCommit("abc"), [101]);
  assert.equal(commitCalls, 2);
});

test("getAuthorMergedPrCounts does not retry plain permission 403", async () => {
  let calls = 0;
  const octokit = createMockOctokit({
    request: async () => {
      calls++;
      const err = new Error("Forbidden") as Error & { status?: number };
      err.status = 403;
      throw err;
    },
  });
  const adapter = new OctokitAdapter(octokit, repo, { maxRetryDelayMs: 5 });
  const counts = await adapter.getAuthorMergedPrCounts(["alice"]);
  assert.equal(calls, 1);
  assert.deepEqual(counts.get("alice"), { kind: "unavailable" });
});

test("getPullRequestFiles paginates up to 3,000 files and flags truncated", async () => {
  let pageCount = 0;
  const octokit = createMockOctokit({
    request: async () => {
      pageCount++;
      const data = Array.from({ length: 100 }, (_, i) => ({
        filename: `src/f-${pageCount}-${i}.ts`,
        additions: 1,
        deletions: 0,
        patch: "+x",
      }));
      return { data, headers: {} };
    },
  });

  const adapter = new OctokitAdapter(octokit, repo);
  const res = await adapter.getPullRequestFiles(10);
  assert.equal(pageCount, 30);
  assert.equal(res.files.length, 3000);
  assert.equal(res.truncated, true);
});

test("getAuthorMergedPrCounts retries once on 429, marks capped/incomplete, and degrades failures", async () => {
  const attempts = new Map<string, number>();
  const octokit = createMockOctokit({
    request: async (_route, params) => {
      const q = String(params?.q ?? "");
      const count = (attempts.get(q) ?? 0) + 1;
      attempts.set(q, count);

      if (q.includes("author:alice")) {
        if (count === 1) {
          const err = new Error("Rate limited") as Error & {
            status?: number;
            response?: { headers?: Record<string, string> };
          };
          err.status = 429;
          err.response = { headers: { "retry-after": "0" } };
          throw err;
        }
        return { data: { total_count: 7, incomplete_results: false }, headers: {} };
      }
      if (q.includes("author:bob")) {
        return { data: { total_count: 1500, incomplete_results: false }, headers: {} };
      }
      throw new Error("Boom");
    },
  });

  const adapter = new OctokitAdapter(octokit, repo, { maxRetryDelayMs: 5 });
  const counts = await adapter.getAuthorMergedPrCounts(["alice", "bob", "carol", "ghost"]);
  assert.deepEqual(counts.get("alice"), { kind: "exact", count: 7 });
  assert.deepEqual(counts.get("bob"), { kind: "capped", count: 1000 });
  assert.deepEqual(counts.get("carol"), { kind: "unavailable" });
  assert.deepEqual(counts.get("ghost"), { kind: "unavailable" });
});

test("listIssueComments paginates and preserves author metadata", async () => {
  let calls = 0;
  const octokit = createMockOctokit({
    request: async () => {
      calls++;
      if (calls === 1) {
        return {
          data: Array.from({ length: 100 }, (_, i) => ({
            id: i + 1,
            body: `c${i}`,
            user: { login: "alice", type: "User" },
          })),
          headers: {},
        };
      }
      return {
        data: [{ id: 101, body: "bot", user: { login: "github-actions[bot]", type: "Bot" } }],
        headers: {},
      };
    },
  });

  const adapter = new OctokitAdapter(octokit, repo);
  const { comments, truncated } = await adapter.listIssueComments(42);
  assert.equal(comments.length, 101);
  assert.equal(truncated, false);
  assert.equal(comments[100]?.authorLogin, "github-actions[bot]");
});

test("listIssueComments flags truncated at MAX_PAGES and paginateGraphql stops on duplicate cursor", async () => {
  let commentPages = 0;
  let gqlPages = 0;
  const adapter = new OctokitAdapter(
    createMockOctokit({
      request: async () => {
        commentPages++;
        return {
          data: Array.from({ length: 100 }, (_, i) => ({
            id: commentPages * 100 + i,
            body: "x",
            user: { login: "alice" },
          })),
        };
      },
      graphql: async () => {
        gqlPages++;
        return {
          repository: {
            issue: {
              createdAt: "2026-12-01T00:00:00Z",
              closedByPullRequestsReferences: {
                nodes: [{ number: 1 }],
                pageInfo: { hasNextPage: true, endCursor: "stuck-cursor" },
              },
              timelineItems: {
                nodes: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        };
      },
    }),
    repo,
  );

  const res = await adapter.listIssueComments(42);
  assert.equal(commentPages, 50);
  assert.equal(res.truncated, true);

  await adapter.getIssueCompetingPrs(42);
  // 2 pages for closing PRs (page 1 -> "stuck-cursor", page 2 repeats "stuck-cursor" -> stop) + 1 page for cross-refs
  assert.equal(gqlPages, 3);
});

test("getAuthorMergedPrCounts retries GraphQL 429 once and skips REST fan-out when still rate-limited", async () => {
  let gqlCalls = 0;
  let restCalls = 0;
  const adapter = new OctokitAdapter(
    createMockOctokit({
      graphql: async () => {
        gqlCalls++;
        const err = new Error("Rate limited") as Error & {
          status?: number;
          response?: { headers?: Record<string, string> };
        };
        err.status = 429;
        err.response = { headers: { "retry-after": "0" } };
        throw err;
      },
      request: async () => {
        restCalls++;
        return { data: { total_count: 1, incomplete_results: false } };
      },
    }),
    repo,
    { maxRetryDelayMs: 5 },
  );

  const counts = await adapter.getAuthorMergedPrCounts(["alice", "bob"]);
  assert.equal(gqlCalls, 2); // initial + 1 retry
  assert.equal(restCalls, 0); // must NOT amplify into REST storm while rate-limited
  assert.deepEqual(counts.get("alice"), { kind: "unavailable" });
  assert.deepEqual(counts.get("bob"), { kind: "unavailable" });
});

test("getRepoConfig returns null for directories and rethrows 403", async () => {
  const dirAdapter = new OctokitAdapter(
    createMockOctokit({
      request: async () => ({ data: { type: "dir" } }),
    }),
    repo,
  );
  assert.equal(await dirAdapter.getRepoConfig(), null);

  const forbiddenAdapter = new OctokitAdapter(
    createMockOctokit({
      request: async () => {
        const err = new Error("Forbidden") as Error & { status?: number };
        err.status = 403;
        throw err;
      },
    }),
    repo,
  );
  await assert.rejects(() => forbiddenAdapter.getRepoConfig(), /Forbidden/);
});

test("getPullRequestSnapshot retries once on 429 rate limit", async () => {
  let calls = 0;
  const adapter = new OctokitAdapter(
    createMockOctokit({
      graphql: async () => {
        calls++;
        if (calls === 1) {
          const err = new Error("Rate limited") as Error & {
            status?: number;
            response?: { headers?: Record<string, string> };
          };
          err.status = 429;
          err.response = { headers: { "retry-after": "0" } };
          throw err;
        }
        return {
          repository: {
            pullRequest: {
              number: 1,
              title: "Ok",
              url: "https://github.com/acme/widgets/pull/1",
              isDraft: false,
              mergeable: "MERGEABLE",
              headRefOid: "abc",
              createdAt: "2026-12-01T00:00:00Z",
              author: { login: "alice" },
              commits: { nodes: [] },
            },
          },
        };
      },
    }),
    repo,
    { maxRetryDelayMs: 5 },
  );

  const snap = await adapter.getPullRequestSnapshot(1);
  assert.equal(calls, 2);
  assert.equal(snap.mergeable, "mergeable");
});

test("getRepoConfig decodes default-branch base64 JSON and returns null on 404", async () => {
  const encoded = Buffer.from(JSON.stringify({ minPrs: 3 }), "utf8").toString("base64");
  const octokitOk = createMockOctokit({
    request: async (route, params) => {
      assert.equal(route, "GET /repos/{owner}/{repo}/contents/{path}");
      assert.equal(params?.path, ".github/pr-matrix.json");
      assert.equal("ref" in (params ?? {}), false); // must read default branch only
      return { data: { type: "file", encoding: "base64", content: encoded } };
    },
  });
  const adapterOk = new OctokitAdapter(octokitOk, repo);
  assert.equal(await adapterOk.getRepoConfig(), JSON.stringify({ minPrs: 3 }));

  const octokit404 = createMockOctokit({
    request: async () => {
      const err = new Error("Not Found") as Error & { status?: number };
      err.status = 404;
      throw err;
    },
  });
  const adapter404 = new OctokitAdapter(octokit404, repo);
  assert.equal(await adapter404.getRepoConfig(), null);
});

test("getAuthorMergedPrCounts batches via parameterized GraphQL aliases and chunks at 10", async () => {
  const gqlCalls: Array<{ query: string; vars: Record<string, unknown> }> = [];
  const restCalls: string[] = [];
  const octokit = createMockOctokit({
    graphql: async (query, vars) => {
      gqlCalls.push({ query, vars: vars ?? {} });
      const out: Record<string, { issueCount: number }> = {};
      for (const [key, val] of Object.entries(vars ?? {})) {
        const idx = key.slice(1);
        const isBig = String(val).includes("author:big");
        out[`u${idx}`] = { issueCount: isBig ? 1200 : Number(idx) + 1 };
      }
      return out;
    },
    request: async (route) => {
      restCalls.push(route);
      return { data: { total_count: 0, incomplete_results: false } };
    },
  });

  const adapter = new OctokitAdapter(octokit, repo);
  const logins = [
    ...Array.from({ length: 10 }, (_, i) => `user${i}`),
    "dependabot[bot]",
    "big",
    "ghost",
  ];
  const counts = await adapter.getAuthorMergedPrCounts(logins);

  assert.equal(gqlCalls.length, 2); // 10 + 2 (ghost skipped)
  assert.equal(restCalls.length, 0);
  // Ensure logins are passed as variables, never interpolated into the query string
  assert.equal(gqlCalls[1]?.query.includes("dependabot[bot]"), false);
  assert.equal(gqlCalls[1]?.vars.q0, "repo:acme/widgets type:pr is:merged author:dependabot[bot]");
  assert.deepEqual(counts.get("user0"), { kind: "exact", count: 1 });
  assert.deepEqual(counts.get("dependabot[bot]"), { kind: "exact", count: 1 });
  assert.deepEqual(counts.get("big"), { kind: "capped", count: 1000 });
  assert.deepEqual(counts.get("ghost"), { kind: "unavailable" });
});

test("getAuthorMergedPrCounts falls back to REST when GraphQL fails", async () => {
  const octokit = createMockOctokit({
    graphql: async () => {
      throw new Error("GraphQL unavailable");
    },
    request: async () => ({ data: { total_count: 9, incomplete_results: false } }),
  });
  const adapter = new OctokitAdapter(octokit, repo);
  const counts = await adapter.getAuthorMergedPrCounts(["alice"]);
  assert.deepEqual(counts.get("alice"), { kind: "exact", count: 9 });
});
