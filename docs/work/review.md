# pr-matrix Code & Security Review

Phase: `itp-review`
Date: 2026-12-29
Reviewed against: `946f629` (greenfield working tree; no prior implementation baseline)
Verdict: **changes-requested** (2 blocking correctness/security findings + quick hardening fixes)

---

## Standards (`code-review` Standards Axis)

- **Hard violations:** None against `tsconfig.json`, `biome.json`, `architecture.md`, or `ADR-0001`–`0003`. `octokit` is the sole runtime dependency, `src/core/` is pure with zero I/O, GitHub calls sit behind `GitHubPort`, and tests use `FakeGitHubAdapter`.
- **Doc drift (judgement calls):**
  - `src/github/port.ts:8`, `src/app/run.ts:30`: `viewerCanUpdate?: boolean` is absent from `architecture.md` and never populated by `OctokitAdapter.listIssueComments`, leaving production dependent solely on `authorType.toLowerCase() === "bot"`.
  - `src/core/diff.ts:114-116`: `computePairwiseSimilarity` uses inline types rather than named `NormalizedPr[]` / `SimilarityMap` referenced in `architecture.md:50`.
  - `src/core/diff.ts:92-95`: `MAX_TOKENIZED_LINES_PER_PR = 5000` triggers path fallback, undocumented in `ADR-0003:19`.
  - `docs/architecture/architecture.md:134`: `UNK-12` still mentions `esbuild` instead of `bun build --target=node`.
- **Fowler baseline smells (judgement calls):**
  - **Duplicated Code** — `src/github/octokit-adapter.ts:69-101, 138-169, 175-209`: three near-identical GraphQL cursor loops.
  - **Duplicated Code** — `src/app/run.ts:63-66` vs `79-82`: repeated closing-issue union loop.
  - **Duplicated Code** — `src/core/diff.ts:24-26` vs `33-35`: repeated path normalization + basename extraction.
  - **Mysterious Name** — `src/core/diff.ts:92-95`: overloads `missingPatch` to represent line-cap truncation.
  - **Primitive Obsession** — `src/core/types.ts:8-13`: `CheckItem` flattens `check_run`/`status_context` into optional fields rather than a discriminated union.
  - **Primitive Obsession** — `src/github/octokit-adapter.ts:276,341,401` and `src/app/run.ts:141,158`: repeated bare `"ghost"` literal.
  - **Speculative Generality** — `src/github/port.ts:8`: `viewerCanUpdate?: boolean` is set only in `test/app/fake-github.ts:78`.

*Summary:* 0 hard violations; 11 judgement-call notes (worst: dead `viewerCanUpdate` leaving `authorType === "bot"` as sole production guard).

---

## Spec (`code-review` Spec Axis)

- **Missing / partial:**
  - `ISSUE-004` (`listIssueComments`): `src/github/octokit-adapter.ts:399-406` never populates `viewerCanUpdate` (always `undefined`).
  - `ISSUE-001` / `ISSUE-004`: `test/smoke/bootstrap.test.ts` runs `process.execPath` (Bun under `bun test`), leaving Node/`node24` untested automatically unless `node` is also invoked.
  - `REQ-04` / `AC-04.4`: `src/github/queries.ts:89` fetches `contexts(first: 100)` with no pagination (>100 checks silently truncated).
  - `REQ-02` / `AC-02.3`: `src/github/octokit-adapter.ts:106-116` fetches only page 1 of commit-to-PR results.
  - `REQ-07`: renders `(${row.fileCount}f)` (`src/core/render.ts:36`) instead of `(${row.fileCount} files)`.
- **Unrequested behavior (minor):**
  - `src/app/events.ts:110` accepts `pull_request` alongside `pull_request_target`.
  - `src/app/events.ts:45` falls back to `env.GITHUB_TOKEN` when `INPUT_GITHUB-TOKEN` is unset.
  - `src/core/matrix.ts:24,33-34` handles extra GitHub states (`STARTUP_FAILURE`, `WAITING`, `REQUESTED`).
- **Subtle bugs:**
  - **`TM-002` / `REQ-08` (Blocking):** `isCanonicalCandidate` (`src/app/run.ts:28-32`) matches any `authorType === "bot"`. Another bot quoting `<!-- pr-matrix:issue-N -->` with a lower `id` triggers `403` -> warns -> `POST`s a **new duplicate comment on every run**.
  - `src/core/diff.ts:91-94`: `break` exits only the inner line loop, still calling `file.patch.split` on remaining files.
  - `src/github/octokit-adapter.ts:39-44`: `parseRetryAfterMs` waits `1000ms` and retries any `403`/`429` lacking `retry-after`, including non-rate-limit permission `403`s.
- **Documentation impact:** `README.md` is current; stale `npm`/`esbuild`/`node:test` mentions remain in `docs/product/acceptance-criteria.md:58`, `docs/product/decisions.md:16`, `docs/architecture/architecture.md:126,134-135`, `docs/architecture/ADR/0001-typescript-node24-github-action.md:9,29`, and historical slice files `docs/work/ISSUE-001.md`–`ISSUE-004.md`.

*Summary:* 5 partial/missing, 3 unrequested, 3 bugs (worst: `TM-002` duplicate-comment loop via any-bot marker match).

---

## Security (`differential-review` vs Threat Model)

Note: Greenfield codebase — reviewed against `docs/architecture/pr-matrix-threat-model.md` (`TM-001`–`TM-008`) with no prior code baseline.

### Findings
1. **MEDIUM (Blocking) — Any-Bot Marker Hijacking & Duplicate-Comment Loop (`TM-002`)**
   - `src/app/run.ts:27-31, 192-199`, `src/github/octokit-adapter.ts:399-404`
   - Any third-party bot posting `<!-- pr-matrix:issue-N -->` with a lower comment `id` becomes canonical -> `403` -> `POST`s a new duplicate on every run (or overwrites the other bot's comment if writable).
   - **Fix:** Resolve the authenticated actor login (`getActorLogin()` — `GET /user` falling back to `"github-actions[bot]"` on `403` for Actions `GITHUB_TOKEN`), match canonical comments strictly to that actor login, and remove dead `viewerCanUpdate`.
2. **MEDIUM (Blocking) — Unbounded Concurrent PR Fan-Out (`TM-004`/`TM-006`)**
   - `src/app/run.ts:122-129`
   - Unbounded `Promise.all` across all competing PRs can trigger GitHub secondary rate limits on flooded issues.
   - **Fix:** Bound in-flight PR fetches (concurrency `5`).
3. **LOW — `issue-number` Override Bypasses Event Authz (`TM-001`/`TM-005`)**
   - `src/app/events.ts:84-86`
   - Non-empty `issue-number` short-circuits event checks even outside `workflow_dispatch`.
   - **Fix:** Allow `issueNumberOverride` only when `eventName === "workflow_dispatch"`.
4. **LOW — Patch Split Runs After Line Cap (`TM-006`)**
   - `src/core/diff.ts:91-95`
   - Skip `file.patch.split` once `seenLines >= MAX_TOKENIZED_LINES_PER_PR` (still record `filePaths`).
5. **LOW — Workflow & Supply-Chain Hardening (`TM-001`/`TM-008`)**
   - `README.md:29-30, 51`, `.github/workflows/ci.yml:13-21`
   - Add `workflows: [...]` note and SHA-pin guidance in `README.md`; verify built `dist/index.js` freshness in `ci.yml`.

### Verified Clean Controls
- `TM-001` (no fork checkout, no `${{ }}` in `run:`, minimal permissions, `ci.yml` uses `contents: read` + `--frozen-lockfile`)
- `TM-003` (`sanitizeMarkdownCell` escapes `\r`/`\n`/`\t`, `-->`, `\`, `|`, `<`, `>`, `[`, `]`)
- `TM-004` (linear-time regexes + `O(n)` strippers + 10-issue cap)
- `TM-005` (`issue_comment` authz & non-PR check)
- `TM-006` (`renderMatrixComment` monotonic trim loop)
- `TM-007` (`escapeWorkflowAnnotation` escapes `%`, `\r`, `\n`)

---

## Consolidated Fix List (Blocking + Quick Hardening)

### Blocking
- [ ] **B1 (`TM-002`):** Match canonical marker comment to the authenticated actor login (`GitHubPort.getActorLogin`), remove speculative `viewerCanUpdate`, and test third-party bot marker comment isolation.
- [ ] **B2 (`TM-004`/`TM-006`):** Bound PR snapshot/file fetch concurrency in `src/app/run.ts` (e.g., max `5` in flight).
- [ ] **B3 (`REQ-04` / `AC-04.4`):** Paginate `statusCheckRollup.contexts` in `src/github/queries.ts` / `octokit-adapter.ts`.

### Non-Blocking Quick Fixes (bundle in same pass)
- [ ] **N1:** Require `eventName === "workflow_dispatch"` for `issue-number` override (`src/app/events.ts`).
- [ ] **N2:** Skip `file.patch.split` after `MAX_TOKENIZED_LINES_PER_PR` (`src/core/diff.ts`).
- [ ] **N3:** Only retry `429` or `403` with `retry-after` / `x-ratelimit-remaining: 0` (`src/github/octokit-adapter.ts`).
- [ ] **N4:** Paginate `findOpenPrsByCommit` (`src/github/octokit-adapter.ts`).
- [ ] **N5:** Render `(${row.fileCount} files)` (`src/core/render.ts`) to match `REQ-07`.
- [ ] **N6:** Update `README.md` (`workflows: [...]` + SHA-pin note), `.github/workflows/ci.yml` (`git diff --exit-code dist/index.js`), and stale `npm`/`esbuild`/`node:test` mentions in `docs/product/acceptance-criteria.md`, `docs/product/decisions.md`, `docs/architecture/architecture.md`, `docs/architecture/ADR/0001-typescript-node24-github-action.md`.
- [ ] **N7:** Deduplicate `findOpenPrsByCommit` / `getPrClosingIssues` GraphQL cursor loops and helper `normalizePath` only where cleanly smaller.
