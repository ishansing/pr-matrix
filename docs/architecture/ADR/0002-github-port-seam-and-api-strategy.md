# ADR-0002: `GitHubPort` Seam and GitHub API Strategy

- Status: Accepted
- Date: 2026-12-29
- Traceability: `DEC-03`, `DEC-06`, `DEC-10`, `DEC-14`, `REQ-02`–`REQ-04`

## Context

`pr-matrix` relies on several GitHub API behaviors verified in [research.md](../product/research.md):
- `Issue.closedByPullRequestsReferences` (not `closingIssuesReferences`) lists PRs linked to an issue.
- Non-default branch closing keywords only appear in `CROSS_REFERENCED_EVENT` / PR body.
- Actions suppresses `check_suite` triggers for Actions-created CI; `workflow_run` (`completed`) must be used and may arrive with `pull_requests: []` for forks.
- `GET /commits/{ref}/check-runs` misses legacy commit statuses.
- `GET /search/issues` has a separate 30 req/min rate limit and collapses deleted users into `ghost`.

## Decision

1. Isolate all GitHub REST/GraphQL calls behind a narrow `GitHubPort` interface (`src/github/port.ts`) with two adapters: `OctokitAdapter` (production) and `FakeGitHubAdapter` (tests).
2. Detect competing PRs by unioning paginated `Issue.closedByPullRequestsReferences` (`includeClosedPrs: false`, `excludeUserLinked: false`) with open same-repo PRs from paginated `CROSS_REFERENCED_EVENT` items whose body matches a strict closing keyword for `#N`.
3. Fetch CI status via GraphQL `statusCheckRollup` on the PR head commit (single round-trip covering both check runs and commit statuses). Document both `checks: read` and `statuses: read` permissions pending verification (`UNK-11`).
4. Fetch PR files via paginated `GET /repos/{owner}/{repo}/pulls/{n}/files` (`per_page=100`, capped at 3,000 files with `filesTruncated` flag).
5. Fetch author merged PR counts via deduplicated REST `GET /search/issues?q=repo:owner/repo+type:pr+is:merged+author:login&per_page=1`, skipping `ghost` (`n/a`), flagging `>=1000` / `incomplete_results`, honoring one bounded `Retry-After` retry, and degrading to `n/a` on failure.

## Alternatives Considered

- **Mocking `octokit` HTTP routes directly in tests:** Couples tests to endpoint shapes rather than domain contracts.
- **GraphQL aliased `search` batching for author counts:** Unverified CPU/point cost and `[bot]` query parity (`ASM-03`); defer unless real repos hit the 30 req/min REST search limit.
- **Raw `application/vnd.github.diff`:** Unpaginated and fails with `406` / `too_large` on large PRs.

## Consequences

- Clean, fast integration testing with `FakeGitHubAdapter`.
- Accurate CI rollup across Check Runs and legacy Commit Statuses in one query.
- Conservative, resilient author-history lookups with clear degradation rather than aborting matrix updates.
