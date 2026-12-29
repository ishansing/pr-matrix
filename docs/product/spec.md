# pr-matrix Specification

Phase: `itp-spec`
Date: 2026-12-29
Source decisions: [decisions.md](decisions.md) (`DEC-01`–`DEC-14`)
Research baseline: [research.md](research.md)

## Goal

Compute and maintain a single deterministic triage matrix comment on GitHub issues that accumulate competing pull requests, so maintainers can compare PR readiness, diff size, test coverage, CI status, diff similarity, response time, author history, and top-candidate compare links at a glance.

## Scope & Non-Goals

In scope:
- Pure, transport-agnostic deterministic core library in TypeScript (developed/tested with Bun; bundled with `bun build --target=node` for GitHub Actions `node24`).
- Bundled GitHub Action (`dist/index.js`, `action.yml` with `runs.using: 'node24'`) supporting `pull_request_target`, `workflow_run`, `issue_comment`, and optional manual `issue-number` override (`workflow_dispatch`).
- Read/comment-only operation against GitHub APIs.

Out of scope for MVP (per `decisions.md`):
- Hosted GitHub App / webhook server (keep core transport-agnostic for future reuse).
- Custom repository config file (`.pr-matrix.yml`).
- Auto-closing PRs, adding/removing labels, or heuristic bot classification.
- Full `N × N` similarity matrix in the summary comment.
- Any LLM/AI inference.

## Requirements

### REQ-01: Action Entrypoint, Triggers, & Authorization
- Action inputs (zero required config beyond token):
  - `github-token` (default `${{ github.token }}`)
  - `min-prs` (integer, default `2`, minimum `1`)
  - `max-rows` (integer, default `30`, minimum `1`)
  - `command` (string, default `/pr-matrix`)
  - `issue-number` (optional positive integer for manual runs / `workflow_dispatch`)
- Supported GitHub event triggers:
  - `pull_request_target`: `opened`, `synchronize`, `reopened`, `closed`, `ready_for_review`, `converted_to_draft`, `edited`
  - `workflow_run`: `types: [completed]`
  - `issue_comment`: `created` (fires only when trimmed body matches `command` as a standalone command line on an **issue**, not a PR comment, and `author_association` is `OWNER`, `MEMBER`, or `COLLABORATOR`)
  - Manual `workflow_dispatch` (requires `issue-number` input)
- Validation: reject non-positive/non-numeric `min-prs`, `max-rows`, or `issue-number` before making API calls.
- Security boundary: run solely on base-repository context; **never** check out or execute untrusted fork PR code; avoid interpolating untrusted event fields into shell commands.
- Minimum workflow permissions: `issues: write`, `pull-requests: read`, `checks: read`, `statuses: read`.

### REQ-02: Affected-Issue Resolution
Given an event payload, resolve the deduplicated list of affected issue numbers in the current repository (`owner/repo`):
- `issue_comment` (authorized command) or `issue-number` override: `[issueNumber]`.
- `pull_request_target`: fetch `PullRequest.closingIssuesReferences` for the PR, union with strict closing-keyword matches (`close`/`closes`/`closed`, `fix`/`fixes`/`fixed`, `resolve`/`resolves`/`resolved` followed by `#N` or same-repo `owner/repo#N`, case-insensitive, ignoring fenced code blocks and HTML comments) parsed from the PR body. On `edited`, also parse `payload.changes.body.from` so removing a closing keyword refreshes the previously linked issue.
- `workflow_run` (`completed`): resolve PR number(s) from `workflow_run.pull_requests[]` first; if empty (common for forked PRs), query `GET /repos/{owner}/{repo}/commits/{head_sha}/pulls` (open PRs matching `head_sha`), then apply the same PR-to-issue resolution.
- Ignore cross-repository issue references that do not match the current `owner/repo`.

### REQ-03: Competing-PR Detection
For each affected issue `#N`, recompute competing open PRs from live GitHub state:
- Query `Issue.closedByPullRequestsReferences` with `includeClosedPrs: false` and `excludeUserLinked: false` (captures default-branch closing links and manual Development sidebar links).
- Query `Issue.timelineItems` (`itemTypes: [CROSS_REFERENCED_EVENT]`, paginated) and include open **same-repo** `PullRequest` sources whose body contains a strict closing-keyword match targeting `#N` (captures non-default branch targets without pulling in casual mentions).
- Deduplicate by PR number. Always recompute from live state so unlinks, closures, and body edits take effect automatically.

### REQ-04: Per-PR Metrics Collection
For each competing open PR, collect:
- **Identity & status:** PR number, title (sanitized for Markdown table rendering), URL, author login (verbatim, including GitHub `[bot]` suffixes), draft vs ready (`isDraft`), head commit SHA, creation timestamp (`createdAt`), and elapsed time from issue `createdAt` to PR `createdAt` (formatted concisely, e.g., `12m`, `3h`, `2d`).
- **Files & diff size:** Fetch all pages of `GET /repos/{owner}/{repo}/pulls/{pull_number}/files` (`per_page=100`, up to GitHub's 3,000-file ceiling). Flag `filesTruncated` if 3,000 files are returned. Exclude built-in ignored lockfiles/generated files from the effective diff size (`additions + deletions`) and file count while keeping raw counts available when helpful (e.g., flag ignored files omitted).
- **Test-file detection:** Mark `touchesTests: true` if any non-ignored changed file matches built-in patterns: `*.test.*`, `*.spec.*`, `__tests__/`, `tests/`, `test/`, `*_test.go`, `test_*.py`, `*_test.py`, `*Test.java`, `*_spec.rb` (case-insensitive path matching).
- **CI check status:** Derive a single deterministic status (`passing`, `failing`, `pending`, `none`) using GraphQL `statusCheckRollup` (or REST `check-runs` + `status` fallback — exact choice in `architecture.md`). Mapping:
  - Any failed/timed-out/cancelled/action-required/error check -> `failing`
  - Otherwise any queued/in-progress/pending/expected check -> `pending`
  - Otherwise any passing/neutral/skipped check -> `passing`
  - Otherwise no checks -> `none`
- **Author merged PR count:** Deduplicate lookups per unique `author.login` per run.
  - `ghost` -> display `n/a` (GitHub collapses all deleted accounts into `ghost`).
  - Standard account (including `[bot]` logins) -> exact count of merged PRs by that author in `owner/repo`.
  - Search cap (`>= 1000`) or `incomplete_results: true` -> mark capped and display `≥1000` / `≥N`.
  - Honor `Retry-After` / secondary rate limits gracefully (if lookup fails after bounded retry, display `n/a` rather than aborting the entire matrix).

### REQ-05: Deterministic Diff Similarity
Compute exact pairwise similarity across all competing PRs (at most `O(k²)`):
- Ignore built-in lockfiles and generated files (e.g., `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, `bun.lockb`, `Cargo.lock`, `poetry.lock`, `uv.lock`, `go.sum`, `Gemfile.lock`, `composer.lock`, `*.min.js`, `*.min.css`, `*.map`, `*.snap`, `dist/*`).
- **Tokenization:** From each non-ignored file's `patch`, extract only added/removed content lines (starting with `+`/`-`, excluding `+++`/`---` headers and `@@ ... @@` hunk headers), strip leading `+`/`-`, normalize runs of whitespace to single spaces, drop empty lines, and prefix each normalized line with the file path (so identical changes like `return null;` in unrelated files do not falsely collide).
- **Metric:** Exact **Jaccard similarity** $|A \cap B| / |A \cup B|$ on the normalized line-token sets (range `0`–`1`, rendered as rounded integer percentage `0%`–`100%`). If both sets are empty, similarity is `0%`.
- **Missing patch fallback:** If a PR has one or more non-ignored files with missing `patch` (binary or truncated by GitHub), compute **file-path Jaccard** over non-ignored filenames for pairs involving that PR and mark the cell as partial (e.g., `~60%*` with a footnote).
- **Display:** For each PR, show its **nearest peer** (highest similarity among all other competing PRs; tie-break by lower PR number), e.g., `#42 (84%)`, or `—` when fewer than 2 PRs exist.

### REQ-06: Deterministic Ranking & Top-Candidate Compare Links
- **Sort order** (applied to table rows and candidate selection):
  1. Ready (non-draft) before draft.
  2. CI status: `passing` > `pending` > `none` > `failing`.
  3. Touches tests: `true` > `false`.
  4. Non-ignored diff size (`additions + deletions`): ascending.
  5. PR creation time (`createdAt`): ascending (earliest first).
  6. PR number: ascending (final deterministic tie-breaker).
- **Top candidates:** Select up to the first **3 ready (non-draft)** PRs from the sorted list.
- **Compare links:** For each unordered pair among the top candidates (max 3 pairs: A↔B, A↔C, B↔C), generate a three-dot commit-SHA compare URL:
  `https://github.com/{owner}/{repo}/compare/{shaA}...{shaB}`
  (If same repo network, GitHub resolves commit SHAs directly.) If fewer than 2 ready candidates exist, display a short note instead of compare links.

### REQ-07: Summary Comment Rendering, Sanitization, & Size Budget
- **Hidden HTML marker:** First line is `<!-- pr-matrix:issue-{issueNumber} -->`.
- **Markdown sanitization:** Escape untrusted PR-derived strings (titles, author logins, error text) so they cannot break table columns (`|`), inject newlines, close HTML comments (`-->`), or inject raw HTML/script/links into the summary comment.
- **Table columns:**
  - PR (link + `#number` + sanitized short title, truncated cleanly)
  - Status (`ready` / `draft`)
  - Author (verbatim login)
  - Merged PRs (`count`, `≥N`, or `n/a`)
  - Diff (`+A/-D (F files)`, noting ignored/truncated if applicable)
  - Tests (`yes` / `no`)
  - CI (`passing` / `failing` / `pending` / `none`)
  - Nearest Match (`#peer (XX%)`, `*` if path fallback)
  - Opened (`+{elapsed}` since issue creation)
- **Footer:**
  - Direct compare links section for top candidates (or fallback note).
  - Footnote explanations when truncated files, path-fallback similarity, capped author counts, or omitted rows occur.
  - Last-updated note (deterministic content; avoid embedding volatile timestamps if not needed, or keep in a single line at bottom).
- **Size budget:**
  - Render at most `max-rows` PR rows (default `30`).
  - Hard ceiling: **60,000 characters** (under GitHub's 65,536-char limit, marker included). If the rendered body exceeds 60,000 characters, iteratively drop lowest-ranked rows (and shorten PR titles if needed) until it fits, recording the omitted count in the footer.

### REQ-08: Idempotent Comment Lifecycle
- Scan **all pages** of `GET /repos/{owner}/{repo}/issues/{issueNumber}/comments` for comments whose body contains `<!-- pr-matrix:issue-{issueNumber} -->`.
- Select the **oldest** matching comment (lowest `id`) as the canonical comment to update.
- Behavior against `min-prs` (default `2`):
  - Open competing PR count `>= min-prs`: `PATCH` canonical comment if one exists (skip `PATCH` when body is unchanged to avoid churn), otherwise `POST` a new comment.
  - Open competing PR count `< min-prs`: if a canonical comment exists, `PATCH` it in place with a short current-state summary (showing remaining 0 or 1 PR without stale rows); if none exists, do nothing.

### REQ-09: Concurrency & Error Handling
- Document a GitHub Actions workflow example with:
  - `concurrency: { group: pr-matrix, cancel-in-progress: false }`
  - minimal `permissions:`
  - safe `pull_request_target` + `workflow_run` + optional `issue_comment` usage without checking out fork code.
- Handle transient GitHub API rate limits cleanly (respect `Retry-After` on author lookups).
- Never crash silently: emit clear action failure messages when required inputs/permissions fail; log non-fatal degradations (e.g., partial patch, skipped author count).

## Assumptions & Open Technical Verifications

- **ASM-01** (`unverified`): Exact payload shape when GitHub omits/truncates `patch` on binary or large files. Covered by fallback logic in `REQ-05`; verify via fixtures.
- **ASM-03** (`unverified`): GraphQL `search` aliased `issueCount` point cost and `[bot]` parity vs REST `/search/issues`. Decide client call strategy in `architecture.md`.
- **UNK-11** (`open`): Verify whether GraphQL `statusCheckRollup` requires explicit `statuses: read` alongside `checks: read` under fine-grained `GITHUB_TOKEN` / App permissions.
- **UNK-12** (`open`): Confirm `dist/index.js` runs cleanly on `node24` target as well as local Node `v26.13.1`.
