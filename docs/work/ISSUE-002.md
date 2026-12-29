# ISSUE-002: Pure Core Engine (Keywords, Diff Similarity, Ranking & Rendering)

## Objective
Implement the pure, transport-agnostic deterministic core library (`src/core/`) transforming PR snapshots and changed files into a ranked triage matrix and sanitized Markdown comment within GitHub's size limits.

## Linked Requirement IDs
- `REQ-02` (closing-keyword parsing)
- `REQ-04` (effective diff size, test-file detection, CI status rollup, elapsed time)
- `REQ-05` (deterministic diff similarity + path fallback + nearest peer)
- `REQ-06` (deterministic ranking + top-3 commit-SHA compare links)
- `REQ-07` (marker, Markdown/HTML sanitization, `max-rows`, `60,000`-char ceiling, conditional footnotes)
- Threat-model mitigations: `TM-003`, `TM-004` (linear-time regex), `TM-006`
- Decisions: `DEC-05`, `DEC-06`, `DEC-07`, `DEC-08`, `DEC-09`, `DEC-14`; `ADR-0003`

## Acceptance Criteria
- [ ] `AC-02.1`: `extractClosingIssueNumbers` parses `Fixes #12`, `closes #12`, `Resolved owner/repo#12` (case-insensitive), ignores fenced code blocks, HTML comments, casual mentions, and other repos, using linear-time regexes (`TM-004`).
- [ ] `AC-04.2` & `AC-04.3`: Ignores built-in lockfiles/generated files in effective diff size and similarity; detects test files using the built-in pattern list.
- [ ] `AC-04.4` & `AC-04.6`: Maps CI check contexts to `passing` / `pending` / `none` / `failing` per spec priority; formats elapsed time concisely (`0m` clamp for negative skew, `m`/`h`/`d`).
- [ ] `AC-05.1`–`AC-05.5`: Exact path-prefixed normalized added/removed-line token Jaccard; ignores whitespace/hunk headers/lockfiles; falls back to file-path Jaccard flagged partial (`~XX%*`) when a non-ignored file lacks `patch`; picks nearest peer (tie-break lower PR number, `—` if `< 2` PRs); defends against giant patch strings (`TM-006`).
- [ ] `AC-06.1`–`AC-06.3`: Deterministic sorting (ready before draft, CI, tests, effective diff size asc, `createdAt` asc, PR number asc) and three-dot commit-SHA compare links among up to top 3 ready PRs (fallback note when `< 2` ready PRs).
- [ ] `AC-07.1`–`AC-07.4`: Comment starts with `<!-- pr-matrix:issue-{N} -->`; escapes `|`, `\`, `\r`/`\n`, `<`, `>`, `[`, `]`, and `-->` in untrusted PR strings (`TM-003`); caps rows at `maxRows` and enforces total length `<= 60,000` chars with omitted count footer; shows footnotes only when triggered.
- [ ] Zero imports from `octokit`, `node:fs`, or `node:http` anywhere in `src/core/`.

## Relevant Files / Modules
- `src/core/types.ts`
- `src/core/keywords.ts`
- `src/core/diff.ts`
- `src/core/matrix.ts`
- `src/core/render.ts`
- `test/core/keywords.test.ts`
- `test/core/diff.test.ts`
- `test/core/matrix-render.test.ts`

## Dependencies
- `ISSUE-001` (tooling, TypeScript, `node:test`).

## Out-of-Scope Behavior
- Fetching data from GitHub APIs, event parsing, or Actions entrypoint (handled in `ISSUE-003` and `ISSUE-004`).

## Validation Strategy
- Pure unit tests under `test/core/` using `node:test` and `node:assert/strict` (no mocks, no network).

## Pass Bar & How Judged
- Command: `npm run typecheck && npm run lint && npm test`
- Passing output: Exit code `0`, all `test/core/*.test.ts` suites pass including adversarial sanitization (`TM-003`) and 100-PR `<= 60,000`-char cap tests (`AC-07.3`).

## Documentation Impact
- `none` (internal library; user docs updated in `ISSUE-004`).

## Conditional Specialist Triggers
- `differential-review` at review phase (sanitization & regex surface).

## Merge Gate
- All checks green + `code-review` verdict approved in `itp-review`.
