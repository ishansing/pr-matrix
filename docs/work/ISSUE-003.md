# ISSUE-003: Orchestrator, Event Authz, `GitHubPort` Seam & Idempotent Comment Lifecycle

## Objective
Implement the `GitHubPort` seam (`src/github/port.ts`), event parsing/validation/authorization (`src/app/events.ts`), and full orchestration (`src/app/run.ts`), verified end-to-end against an in-memory `FakeGitHubAdapter`.

## Linked Requirement IDs
- `REQ-01` (input validation, `issue_comment` authorization)
- `REQ-02` (affected-issue resolution across `pull_request_target`, `edited` `changes.body.from`, `closed`, `workflow_run`, `issue_comment`, manual `issue-number`)
- `REQ-03` (competing-PR union & deduplication contract via `GitHubPort`)
- `REQ-04` (author count deduplication, `ghost`, capped/incomplete, failure degradation)
- `REQ-08` (idempotent comment lifecycle: paginated scan, oldest match, skip unchanged, below-threshold in-place `PATCH`)
- `REQ-09` (no duplicate comments, clear errors/warnings)
- Threat-model mitigations: `TM-002` (canonical marker comment author/403 check), `TM-004` (per-PR affected-issue cap of 10), `TM-005`
- Decisions: `DEC-03`, `DEC-04`, `DEC-06`, `DEC-10`, `DEC-11`, `DEC-14`; `ADR-0002`, `ADR-0003`

## Acceptance Criteria
- [ ] `AC-01.1`: `parseActionInputs` rejects invalid `min-prs`, `max-rows`, or `issue-number` with explicit error before any `GitHubPort` call.
- [ ] `AC-01.2`: `issue_comment` fires only on non-PR issues when trimmed body matches `command` and `author_association` is `OWNER`, `MEMBER`, or `COLLABORATOR`; otherwise returns no-op (`TM-005`).
- [ ] `AC-02.2`, `AC-02.3`, `AC-02.4`: Resolves affected issues from `changes.body.from` on `edited`, `workflow_run.head_sha` commit-to-PR fallback when `pull_requests: []`, and closed PRs; caps per-PR affected issues at `10` with warning (`TM-004`).
- [ ] `AC-04.5` & `AC-04.7`: Deduplicates unique author logins across a single issue run; maps `ghost` -> `n/a`; handles capped/`incomplete_results` (`≥N`); degrades individual lookup errors to `n/a` with warning.
- [ ] `AC-08.1`–`AC-08.4` & `AC-09.1`: Selects canonical comment by exact marker (`<!-- pr-matrix:issue-N -->`), ignoring non-bot/spoofed comments when selecting canonical target (`TM-002`, falling back to `POST` on `403` update error); creates comment at `>= minPrs`, `PATCH`es when changed, skips write when identical, updates in place when `< minPrs` and canonical comment exists.

## Relevant Files / Modules
- `src/github/port.ts`
- `src/app/events.ts`
- `src/app/run.ts`
- `test/app/fake-github.ts`
- `test/app/events.test.ts`
- `test/app/run.test.ts`

## Dependencies
- `ISSUE-002` (pure core modules).

## Out-of-Scope Behavior
- Real Octokit REST/GraphQL transport, Actions env wiring, and README documentation (handled in `ISSUE-004`).

## Validation Strategy
- Unit tests for `events.ts` and integration tests for `runPrMatrix` using `FakeGitHubAdapter` covering every acceptance criterion and threat-model scenario (`TM-002`, `TM-004`, `TM-005`).

## Pass Bar & How Judged
- Command: `npm run typecheck && npm run lint && npm test`
- Passing output: Exit code `0`; all `test/app/*.test.ts` and `test/core/*.test.ts` tests pass.

## Documentation Impact
- `none` (user docs updated in `ISSUE-004`).

## Conditional Specialist Triggers
- `differential-review` at review phase (authz, marker spoofing, and fan-out caps).

## Merge Gate
- All checks green + `code-review` verdict approved in `itp-review`.
