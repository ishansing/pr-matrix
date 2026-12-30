# pr-matrix Open Unknowns

Recorded during `itp-research` (2026-12-29). High-impact product/stack decisions belong to `itp-align`; technical verification items belong to `itp-architecture` or tests.

## Product & Delivery Decisions (for `itp-align`)

| ID | Question | Affected Phase |
|---|---|---|
| UNK-01 | Primary delivery model: GitHub Action (`pull_request_target` + `workflow_run` + optional `issue_comment`), hosted GitHub App (webhook-driven, e.g., Probot/Octokit), or pure core library with thin adapter(s)? | `align`, `architecture` |
| UNK-02 | Stack confirmation: TypeScript/Node.js (`node24` Action runtime, official `octokit`, built-in `node:test`) vs Go vs Python? Also package manager (`npm` vs `bun`). | `align`, `architecture` |
| UNK-03 | Issue linkage rules: include PRs targeting **non-default branches** if they contain closing keywords or `CROSS_REFERENCED_EVENT`? Include manually linked PRs (`CONNECTED_EVENT`, `excludeUserLinked: false`)? How to handle `DISCONNECTED_EVENT` and edited PR bodies? | `align`, `spec` |
| UNK-04 | Author merged PR count edge cases: how to display `ghost` (aggregates all deleted users), `[bot]` accounts (without labeling human authors as bots), and capped/partial counts (`>1000` or `incomplete_results: true`)? | `align`, `spec` |
| UNK-05 | Similarity metric & presentation: file-path Jaccard, normalized hunk/line token Jaccard, containment, or weighted composite? Show max-nearest PR (`#N (82%)`) or full matrix? Fallback when `patch` is missing? Built-in lockfile/generated-file ignore list vs configurable? | `align`, `spec` |
| UNK-06 | Compare link strategy: prefer commit SHAs or branch refs for top candidates, and how are "top candidates" selected deterministically? | `align`, `spec` |
| UNK-07 | Concurrency strategy to prevent duplicate summary comments when multiple events fire simultaneously (Actions `concurrency` group vs idempotent marker lookup + PATCH). | `align`, `architecture` |
| UNK-08 | Test-file detection heuristics: default path/filename patterns (e.g., `*.test.*`, `*.spec.*`, `__tests__/`, `*_test.go`, `test_*.py`) vs configurable overrides. | `align`, `spec` |
| UNK-09 | Comment size overflow policy when an issue has many competing PRs (collapse/cap rows to stay under 65,536 chars). | `spec`, `architecture` |

## Technical Verifications (for `itp-architecture` / tests)

| ID | Question | Affected Phase |
|---|---|---|
| UNK-10 | In a GitHub App receiving `check_suite` (`completed`) with `pull_requests: []` for forked PRs, verify SHA-to-PR resolution (`GET /repos/{owner}/{repo}/commits/{sha}/pulls` vs cache). | Covered in `src/app/webhook.ts` (reuses `findOpenPrsByCommit` pagination via `head_sha` fallback; tested in `test/app/webhook.test.ts`) |
| UNK-11 | Verify whether GraphQL `statusCheckRollup` requires explicit `statuses: read` alongside `checks: read` under fine-grained GitHub App / `GITHUB_TOKEN` permissions. | Resolved (live dogfood `52586768789` passed with `checks: read` + `statuses: read`) |
| UNK-12 | Confirm `node:24` compatibility if targeting a GitHub Actions JavaScript action (note local Node is `v26.13.1`). | Resolved (live dogfood `52586768789` ran cleanly on Actions `node24`) |
