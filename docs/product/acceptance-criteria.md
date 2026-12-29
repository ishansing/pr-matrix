# pr-matrix Acceptance Criteria

Linked to [spec.md](spec.md) (`REQ-01`–`REQ-09`). Every criterion is independently testable (unit, integration with mocked GitHub API, or build/smoke verification).

## REQ-01: Action Entrypoint, Triggers, & Authorization
- [ ] **AC-01.1:** Action rejects invalid `min-prs` (`0`, `-1`, `"abc"`), `max-rows` (`0`, `1.5`), or `issue-number` (`0`, `"#12"`) with a clear error before calling the GitHub API.
- [ ] **AC-01.2:** `issue_comment` trigger runs only when the event is on an issue (no `issue.pull_request`), the trimmed body equals `command` (default `/pr-matrix`), and `author_association` is in `{OWNER, MEMBER, COLLABORATOR}`; otherwise it exits as a no-op with zero comment writes.
- [ ] **AC-01.3:** `action.yml` specifies `runs.using: 'node24'` and points to bundled `dist/index.js`.
- [ ] **AC-01.4:** Example workflow in `README.md` (and any repo workflow) requests only `issues: write`, `pull-requests: read`, `checks: read`, `statuses: read`, and never checks out or executes PR head code.

## REQ-02: Affected-Issue Resolution
- [ ] **AC-02.1:** Closing keyword parser extracts `Fixes #12`, `closes #12`, `Resolved owner/repo#12` (case-insensitive) and ignores `#12` inside fenced code blocks, HTML comments, casual mentions (`related to #12`), and cross-repo references to a different `owner/repo`.
- [ ] **AC-02.2:** On `pull_request_target` (`edited`), issue numbers removed from `payload.changes.body.from` are included alongside currently linked issues so the unlinked issue refreshes.
- [ ] **AC-02.3:** On `workflow_run` (`completed`) with empty `pull_requests: []`, resolution falls back to commit-to-PR lookup using `workflow_run.head_sha` and resolves affected issues from matching open PR(s).
- [ ] **AC-02.4:** On `pull_request_target` (`closed`), affected issue numbers are still resolved from the closed PR's closing references / body so the issue's matrix refreshes.

## REQ-03: Competing-PR Detection
- [ ] **AC-03.1:** Combines `Issue.closedByPullRequestsReferences` (`includeClosedPrs: false`, `excludeUserLinked: false`) and open same-repo PRs from paginated `CROSS_REFERENCED_EVENT` items whose body matches a strict closing keyword for `#N`.
- [ ] **AC-03.2:** Excludes closed/merged PRs, cross-repo PRs, and PRs that only casually mention `#N` without a closing keyword or manual Development link.
- [ ] **AC-03.3:** Deduplicates PRs appearing in both sources by PR number.

## REQ-04: Per-PR Metrics Collection
- [ ] **AC-04.1:** Paginates `/pulls/{n}/files` with `per_page=100` until exhaustion or 3,000 files; sets `filesTruncated: true` when the 3,000-file ceiling is hit.
- [ ] **AC-04.2:** Excludes built-in ignored lockfiles/generated files from non-ignored diff size (`additions + deletions`).
- [ ] **AC-04.3:** Detects test files matching built-in patterns (`*.test.*`, `*.spec.*`, `__tests__/`, `tests/`, `test/`, `*_test.go`, `test_*.py`, `*_test.py`, `*Test.java`, `*_spec.rb`) and returns `false` when only non-test files changed.
- [ ] **AC-04.4:** CI rollup maps any failed/timed-out/cancelled/action-required/error check to `failing`; else any pending/queued/in-progress/expected check to `pending`; else any success/neutral/skipped check to `passing`; else `none`.
- [ ] **AC-04.5:** Deduplicates author merged-PR count lookups per unique login within a run; renders `n/a` for `ghost`, `≥1000` (or `≥N`) for capped/`incomplete_results`, exact integer otherwise, and preserves logins verbatim (including `[bot]`) without heuristic bot labeling.
- [ ] **AC-04.6:** Formats elapsed time from issue creation to PR creation deterministically (e.g., `12m`, `3h`, `2d`, clamping negative clock skew to `0m`).
- [ ] **AC-04.7:** Rate-limit/API failure on an author lookup degrades to `n/a` for that author instead of aborting matrix generation.

## REQ-05: Deterministic Diff Similarity
- [ ] **AC-05.1:** Two PRs with identical added/removed non-ignored changes in the same file (even with different surrounding context or whitespace) score `100%`.
- [ ] **AC-05.2:** Two PRs that share only a lockfile change (`package-lock.json`, `go.sum`, etc.) and have distinct source changes score `0%` (not inflated by lockfiles).
- [ ] **AC-05.3:** Identical line text in *different* files does not collide because tokens include file paths.
- [ ] **AC-05.4:** When either PR in a pair has a non-ignored file missing its `patch` field, similarity falls back to file-path Jaccard over non-ignored files and flags the cell as partial (`~XX%*`).
- [ ] **AC-05.5:** Nearest peer picks the highest similarity among other PRs, breaking ties deterministically by lower PR number; returns `—` when fewer than 2 PRs exist.

## REQ-06: Deterministic Ranking & Compare Links
- [ ] **AC-06.1:** Sorting places ready PRs before draft PRs, then orders by CI (`passing > pending > none > failing`), `touchesTests` (`true > false`), non-ignored diff size ascending, `createdAt` ascending, PR number ascending.
- [ ] **AC-06.2:** Emits three-dot commit-SHA compare URLs (`https://github.com/{owner}/{repo}/compare/{shaA}...{shaB}`) for all pairs among up to the top 3 ready (non-draft) PRs (max 3 links).
- [ ] **AC-06.3:** When fewer than 2 ready (non-draft) PRs exist, emits a short fallback note and zero compare links.

## REQ-07: Summary Comment Rendering, Sanitization, & Size Budget
- [ ] **AC-07.1:** Rendered body starts with `<!-- pr-matrix:issue-{issueNumber} -->`.
- [ ] **AC-07.2:** Untrusted PR titles containing `|`, `\n`, `-->`, or `<script>` / HTML tags are escaped/neutralized so the Markdown table structure and hidden marker stay intact.
- [ ] **AC-07.3:** Enforces `max-rows` cap (default `30`) and keeps total body length `<= 60,000` characters even with 100 synthetic PRs and long titles, recording the omitted count in the footer.
- [ ] **AC-07.4:** Footnotes appear only when the corresponding condition occurs (truncated files, partial path fallback, capped author count, omitted rows).

## REQ-08: Idempotent Comment Lifecycle
- [ ] **AC-08.1:** Finds the canonical comment across multiple pages of issue comments (oldest comment ID containing the exact issue marker).
- [ ] **AC-08.2:** When open PR count `>= min-prs` and no canonical comment exists, calls `POST` once.
- [ ] **AC-08.3:** When open PR count `>= min-prs` and canonical comment exists with different body, calls `PATCH` on the oldest matching comment (never `POST`); when body is identical, performs zero writes.
- [ ] **AC-08.4:** When open PR count `< min-prs` and no canonical comment exists, performs zero writes; when one exists, `PATCH`es it in place with the updated below-threshold summary (no stale rows).

## REQ-09: Concurrency & Error Handling
- [ ] **AC-09.1:** Running the action twice with identical GitHub state produces zero duplicate comments and zero unnecessary `PATCH` writes on the second run.
- [ ] **AC-09.2:** Documented workflow includes `concurrency: { group: pr-matrix, cancel-in-progress: false }`.
- [ ] **AC-09.3:** `bun run typecheck`, `bun run lint`, `bun run build`, and `bun test` all exit `0` against the bundled `dist/index.js`.
