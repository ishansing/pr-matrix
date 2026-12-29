# ISSUE-004: `OctokitAdapter`, Actions Entrypoint, Bundle & User Docs

## Objective
Implement the production `OctokitAdapter` (`src/github/queries.ts`, `src/github/octokit-adapter.ts`), wire the thin GitHub Actions entrypoint (`src/action/index.ts`) with safe workflow-command escaping, rebuild `dist/index.js` (`node24`), verify via unit/mocked-Octokit + bundle smoke tests, and update `README.md` with accurate API details and copy-paste minimal-permission workflow YAML.

## Linked Requirement IDs
- `REQ-01` (Action entrypoint, safe minimal-permission workflow docs)
- `REQ-02`, `REQ-03`, `REQ-04` (GraphQL/REST pagination, `closedByPullRequestsReferences`, `CROSS_REFERENCED_EVENT`, `statusCheckRollup`, `/pulls/{n}/files` 3,000-file cap, `/search/issues` `Retry-After`)
- `REQ-08` (paginated comment listing, `POST`/`PATCH`, bot actor identification for `TM-002`)
- `REQ-09` (workflow `concurrency`, escaped log annotations, clean error reporting)
- Threat-model mitigations: `TM-001` (safe workflow YAML), `TM-002` (author metadata), `TM-007` (annotation escaping), `TM-008` (lockfile + clean bundle)
- Decisions: `DEC-01`–`DEC-14`; `ADR-0001`, `ADR-0002`

## Acceptance Criteria
- [ ] `AC-03.1`–`AC-03.3`: `OctokitAdapter.getIssueCompetingPrs` unions paginated `Issue.closedByPullRequestsReferences` (`includeClosedPrs: false`, `excludeUserLinked: false`) and paginated `CROSS_REFERENCED_EVENT` open same-repo PRs matching strict closing keywords, deduplicated by PR number.
- [ ] `AC-04.1`: `getPullRequestFiles` paginates `per_page=100` up to 3,000 files and sets `truncated: true` at ceiling.
- [ ] `getPullRequestSnapshot` reads PR metadata and GraphQL `statusCheckRollup` in one query, mapping both CheckRun and StatusContext nodes into the core rollup shape.
- [ ] `getAuthorMergedPrCounts` skips `ghost`, queries REST `/search/issues?per_page=1`, respects one bounded `Retry-After` retry, marks `>=1000` / `incomplete_results: true`, and degrades lookup errors cleanly.
- [ ] `listIssueComments` paginates all pages and preserves comment author login/type + `viewerCanUpdate` / bot flag so `run.ts` enforces `TM-002`.
- [ ] `src/action/index.ts` reads `INPUT_*` (including hyphenated `INPUT_GITHUB-TOKEN`), `GITHUB_EVENT_NAME`, `GITHUB_EVENT_PATH`, `GITHUB_REPOSITORY`, escapes `%`, `\r`, `\n` in `::warning::` / `::error::` (`TM-007`), and exits non-zero on fatal errors.
- [ ] `npm run build` produces a fresh `dist/index.js` targeting `node24` (`UNK-12`); `test/smoke/bootstrap.test.ts` verifies invalid-input rejection and unauthorized `issue_comment` no-op directly against `dist/index.js`.
- [ ] `README.md` replaces TBD status with accurate usage, corrected GitHub API notes (`closedByPullRequestsReferences`, `workflow_run`, `statusCheckRollup`), Action inputs table, minimal-permission safe workflow YAML (`concurrency: { group: pr-matrix, cancel-in-progress: false }`, zero fork checkout), and local dev/test commands (`AC-01.4`, `AC-09.2`).

## Relevant Files / Modules
- `src/github/queries.ts`
- `src/github/octokit-adapter.ts`
- `src/action/index.ts`
- `dist/index.js`
- `test/github/octokit-adapter.test.ts`
- `test/smoke/bootstrap.test.ts`
- `README.md`

## Dependencies
- `ISSUE-003` (`GitHubPort` seam and `runPrMatrix`).

## Out-of-Scope Behavior
- Hosted GitHub App server, `.pr-matrix.yml` config file, live GitHub repo installation/secrets (`UNK-11` requires a real token in a target repo and is noted as residual verification).

## Validation Strategy
- Mocked Octokit client unit tests (`test/github/octokit-adapter.test.ts`) verifying GraphQL/REST pagination, `3,000`-file ceiling, `Retry-After` handling, and error degradation.
- Bundle smoke test running `node dist/index.js` with fixture env/event files.
- Full check: `npm run typecheck && npm run lint && npm run build && npm test`.

## Pass Bar & How Judged
- Command: `npm run typecheck && npm run lint && npm run build && npm test`
- Passing output: Exit code `0`, all test suites green, `dist/index.js` freshly built, and `README.md` workflow YAML reviewed against `TM-001`.

## Documentation Impact
- `README.md`: update status, API section (matching verified `research.md` facts), Action inputs, copy-paste safe workflow YAML (`pull_request_target`, `workflow_run`, `issue_comment`, `concurrency`), security warning (never check out fork code), and dev commands.

## Conditional Specialist Triggers
- `differential-review` at review phase (trust-boundary entrypoint, Octokit adapter, `README.md` workflow YAML).

## Merge Gate
- All checks green + `code-review` and `differential-review` verdicts approved in `itp-review` + fresh `itp-verify` evidence.
