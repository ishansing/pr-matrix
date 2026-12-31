# pr-matrix Assumptions

Recorded during `itp-research` (2026-12-29). Revisit and confirm/invalidate during `itp-align`, `itp-architecture`, and implementation tests.

| ID | Assumption | Basis / Source | Status |
|---|---|---|---|
| ASM-01 | `GET /repos/{owner}/{repo}/pulls/{pull_number}/files` omits or truncates the `patch` field for binary or very large individual files (exact byte/line threshold not quoted in retrieved docs excerpt). | [research.md](research.md#1-github-graphql--rest-linkage-apis) | Verified for binary files live on PR `#10` (`dogfood-tmp.png`: `patch` field omitted, `+0/-0`) |
| ASM-02 | There can be a brief asynchronous delay between PR creation/edit and GitHub populating `closingIssuesReferences` / `closedByPullRequestsReferences`. | [research.md](research.md#1-github-graphql--rest-linkage-apis) | Unverified — factor into retry or eventual-consistency note |
| ASM-03 | GraphQL `search(type: ISSUE, query: ...)` with aliased `issueCount` fields can fetch multiple authors' merged PR counts in one request without hitting the 30 req/min REST search quota, and matches REST `total_count` for `[bot]` authors. | [research.md](research.md#3-author-merged-pr-count--api-rate-limits) | Verified empirically on `cli/cli` (`dependabot[bot]` returned `421` in both GraphQL and REST) |
| ASM-04 | Commit SHAs in cross-fork compare URLs (`.../compare/SHA1...FORK:SHA2`) stay valid longer than branch names after force-pushes or branch deletion (until GC/fork deletion). | [research.md](research.md#4-cross-fork-compare-links--issue-comment-limits) | Unverified — confirm behavior on deleted forks |
| ASM-05 | Issues attracting 50+ competing PRs will need row truncation/collapsing to stay under the 65,536-character GitHub comment body limit (which includes hidden HTML markers). | [research.md](research.md#4-cross-fork-compare-links--issue-comment-limits) | Confirmed limit; truncation threshold TBD |
| ASM-06 | At MVP scale (`k = 5–20` competing PRs, `<= 190` pairs), exact pairwise similarity (Jaccard / containment) runs in milliseconds without MinHash approximation. | [research.md](research.md#6-deterministic-diff-similarity) | Verified math; benchmark once implemented |
| ASM-07 | This project is greenfield with local toolchains available: `node v26.13.1` (`npm 12.2.3`, `bun 1.4.5`), `python3 3.14.10` (`uv 0.12.5`), `go 1.27.5`, `gh 2.106.0`, `git 2.56.1`. | Local environment check | Verified |
