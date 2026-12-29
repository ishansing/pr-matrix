# pr-matrix Alignment Decisions

Phase: `itp-align` (`grilling`, 2 rounds)
Date: 2026-12-29
Status: All high-impact product, delivery, and stack decisions resolved.

## Verified Facts (from `research.md`)

- GraphQL `Issue.closedByPullRequestsReferences` lists PRs linked to an issue; `PullRequest.closingIssuesReferences` is the inverse.
- Closing keywords (`Fixes`/`Closes`/`Resolves #N`) create auto-close links only when targeting the default branch.
- GitHub Actions suppresses `check_suite`/`check_run` triggers for check suites created by Actions itself; `workflow_run` (`types: [completed]`) is the supported trigger for forked-PR CI completion.
- `pull_request` on public forks provides a read-only `GITHUB_TOKEN`; `pull_request_target` and `workflow_run` run in base-repo context with write access and must never execute untrusted fork code.
- `GET /commits/{ref}/check-runs` misses legacy commit statuses; pair with `GET /commits/{ref}/status` or use GraphQL `statusCheckRollup`.
- REST `/search/issues` has a separate 30 req/min authenticated limit and 1,000-result cap; deleted accounts collapse to `ghost`.
- Issue comment bodies cap at 65,536 characters (including hidden HTML markers).
- GitHub Actions JS actions target `node24`; `octokit` is GitHub's official SDK; Bun supports `node:test`, `bun test`, and `bun build --target=node`.

## Resolved Decisions

| ID | Topic | Decision | Resolves |
|---|---|---|---|
| DEC-01 | Delivery model | Pure, transport-agnostic deterministic core library + **GitHub Action** (no hosted GitHub App in MVP). | UNK-01 |
| DEC-02 | Stack & package manager | **TypeScript** + **Bun** (`bun install`, `bun test`, `bun build --target=node`, official `octokit`). GitHub Actions bundle still targets `node24` (`runs.using: 'node24'`) because Actions has no native `bun` JS runtime. | UNK-02 |
| DEC-03 | Issue linkage rules | Union of `Issue.closedByPullRequestsReferences` (`includeClosedPrs: false`, `excludeUserLinked: false`) and strict closing-keyword matches (`Fixes`/`Closes`/`Resolves #N`) on open PRs appearing in `CROSS_REFERENCED_EVENT`. Always recompute from live state so unlinks and body edits are reflected. | UNK-03 |
| DEC-04 | Comment threshold & lifecycle | Create a summary comment only when `>= min-prs` (default `2`) open competing PRs exist. If a `pr-matrix` comment already exists and the count drops below the threshold (e.g. `1` or `0`), update that comment in place rather than deleting it or leaving stale rows. | — |
| DEC-05 | Diff similarity & noise | Exact normalized added/removed-line token **Jaccard** similarity (stripping hunk headers, whitespace, and a built-in default ignore list of lockfiles/generated files). Fall back to file-path Jaccard when `patch` is omitted (flagged as partial). Display each PR's **nearest peer** (`#N (XX%)`). | UNK-05 |
| DEC-06 | Author merged PR count | Exact integer when available; `n/a` for `ghost` (aggregates deleted accounts); `>=1000` / `>=N` when capped or `incomplete_results: true`. Deduplicate per unique author per run. Display GitHub logins verbatim (including `[bot]` suffixes); never apply heuristic bot labeling. | UNK-04 |
| DEC-07 | Top candidates & compare links | Rank open **ready (non-draft)** PRs deterministically by: CI passing > touches tests > smallest non-ignored diff size (`additions + deletions`) > earliest PR creation time. Emit three-dot **commit SHA** compare links (`.../compare/SHA1...SHA2`) among up to the top 3 candidates (max 3 links: A↔B, A↔C, B↔C). Fallback note when fewer than 2 non-draft candidates exist. | UNK-06 |
| DEC-08 | Test-file detection | Built-in default pattern list covering common ecosystems (`*.test.*`, `*.spec.*`, `__tests__/`, `tests/`, `test/`, `*_test.go`, `test_*.py`, `*_test.py`, `*Test.java`, `*_spec.rb`); no repo config file required in MVP. | UNK-08 |
| DEC-09 | Comment size cap | Cap rendered table rows at `max-rows` (default `30`) plus a hard safety trim keeping the comment body under **60,000 characters** (below GitHub's 65,536-char limit), noting omitted PR count in the footer. | UNK-09 |
| DEC-10 | Action triggers & permissions | Support `pull_request_target` (`opened`, `synchronize`, `reopened`, `closed`, `ready_for_review`, `converted_to_draft`, `edited`), `workflow_run` (`types: [completed]`), and optional `issue_comment` (`created` for `/pr-matrix`, restricted to `OWNER`/`MEMBER`/`COLLABORATOR` via `author_association`). Minimal permissions: `issues: write`, `pull-requests: read`, `checks: read`, `statuses: read`. Never check out or execute untrusted fork code. | — |
| DEC-11 | Concurrency & deduplication | Document an Actions `concurrency` group (`group: pr-matrix`, `cancel-in-progress: false`). In code, scan all pages of issue comments for hidden HTML marker `<!-- pr-matrix:issue-N -->` and `PATCH` the oldest match instead of posting duplicates. | UNK-07 |
| DEC-12 | Action inputs & bundle | Zero required config beyond `github-token` (default `${{ github.token }}`). Optional inputs: `min-prs` (`2`), `max-rows` (`30`), `command` (`/pr-matrix`), `issue-number` (optional manual override for `workflow_dispatch`). Bundle single `dist/index.js` targeting `runs.using: 'node24'` in `action.yml`. | — |
| DEC-13 | Minimal dev tooling | `typescript` (strict), **Bun** (`bun build` bundling + `bun test` runner), `@biomejs/biome` (lint + format). Amended from npm/esbuild/node:test per user feedback. | — |
| DEC-14 | Affected-issue resolution & table order | Resolve affected issue number(s) from the triggering PR (`PullRequest.closingIssuesReferences` + closing-keyword regex on PR body so edited/closed PRs still refresh the issue they targeted), then recompute each affected issue's full matrix from live state. Sort rows: ready before draft, then CI passing > touches tests > smallest non-ignored diff > earliest PR creation time. | — |

## Deferred / Out of Scope for MVP

- Hosted GitHub App server/webhook deployment (keep core transport-agnostic so an App adapter can be added later).
- Custom repo configuration file (`.pr-matrix.yml`) for ignore patterns or test-file globs.
- Auto-closing PRs, applying labels, or heuristic bot classification.
- Full `N × N` similarity matrix in the summary comment.

## Remaining Technical Open Questions (for `architecture` / `verify`)

- `UNK-11`: Confirm whether GraphQL `statusCheckRollup` requires explicit `statuses: read` alongside `checks: read` under fine-grained GitHub App / `GITHUB_TOKEN` permissions.
- `UNK-12`: Confirm `node24` compatibility of bundled `dist/index.js` when running on Node `v26.13.1` locally and in GitHub Actions `node24`.
- `ASM-01`: Verify exact `patch` omission/truncation payload shape for binary/large files via fixtures.
- `ASM-03`: Verify GraphQL `search` aliased `issueCount` point cost and `[bot]` author parity vs REST `/search/issues`.
- **New edge case to decide in `spec` / `architecture`:** On `pull_request_target` (`edited`), if a user *removes* `Fixes #N` from a PR body, `event.payload.changes.body.from` contains the previous body text — check whether `spec` should require inspecting `changes.body.from` so the previously linked issue is refreshed too!
- **Note on `UNK-10`:** Deferred with GitHub App scope; for `workflow_run`, verify payload `pull_requests[]` vs fallback SHA-to-PR lookup (`GET /repos/{owner}/{repo}/commits/{sha}/pulls`).
