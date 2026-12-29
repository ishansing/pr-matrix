# pr-matrix Verification Evidence

Phase: `itp-verify` (`verification-before-completion`)
Date: 2026-12-29
Commit verified: `3d9d2ac` (built on `030b256`, `3ffb4b0`)
Verdict: **pass**

## GitHub Actions CI Verification

- Run [`52578607447`](https://github.com/ishansing/pr-matrix/actions/runs/52578607447) (`030b256` — `fix(ci): pin Bun 1.5.0 and rebuild dist/index.js`): **success** in `10s` (`bun install --frozen-lockfile`, `typecheck`, `lint`, `build`, `git diff --exit-code dist/index.js`, `bun test`).
- Run [`52580781884`](https://github.com/ishansing/pr-matrix/actions/runs/52580781884) (`3d9d2ac` — `chore(ci): bump actions/checkout to v7`): **success** in `9s` with zero deprecation warnings.

## Fresh Local Verification Commands & Results

Command:
```bash
bun run typecheck && bun run lint && bun run build && git diff --exit-code dist/index.js && bun test && node --test test/smoke/bootstrap.test.ts && (grep -rnE "octokit|node:fs|node:http" src/core || echo "CORE_PURE")
```

Observed results (exit code `0`):
- `tsc --noEmit` -> 0 errors.
- `biome check .` -> `Checked 22 files in 16ms. No fixes applied.`
- `bun build src/action/index.ts --target=node --outfile=dist/index.js` -> `Bundled 49 modules in 18ms` (`0.34 MB`).
- `git diff --exit-code dist/index.js` -> exit `0` (committed bundle matches fresh build).
- `bun test` -> **38 pass, 0 fail** across 7 files (`207ms`).
- `node --test test/smoke/bootstrap.test.ts` -> **3 pass, 0 fail** (`327ms`, confirms Bun-built bundle runs cleanly on Node).
- Core purity check (`grep -rnE "octokit|node:fs|node:http" src/core`) -> `CORE_PURE`.

## Acceptance Criteria Traceability

| Requirement | Evidence | Status |
|---|---|---|
| `REQ-01` (`AC-01.1`–`AC-01.4`) | `test/app/events.test.ts` (invalid inputs, `issue_comment` authz, `workflow_dispatch`-only override), `test/smoke/bootstrap.test.ts` (Bun + Node), `action.yml` (`node24`), `README.md` (minimal permissions, `workflows: [...]`, SHA-pin note, zero fork checkout) | Pass |
| `REQ-02` (`AC-02.1`–`AC-02.4`) | `test/core/keywords.test.ts`, `test/app/events.test.ts`, `test/app/run.test.ts` (`previousBody`, `workflow_run` fallback, 10-issue cap), `test/github/octokit-adapter.test.ts` (`findOpenPrsByCommit` pagination) | Pass |
| `REQ-03` (`AC-03.1`–`AC-03.3`) | `test/github/octokit-adapter.test.ts` (paginated `closedByPullRequestsReferences` + same-repo closing-keyword `CROSS_REFERENCED_EVENT`, dedup) | Pass |
| `REQ-04` (`AC-04.1`–`AC-04.7`) | `test/github/octokit-adapter.test.ts` (3,000-file cap, paginated `statusCheckRollup.contexts`, 429 retry, plain-403 no-retry, degradation), `test/core/diff.test.ts`, `test/core/matrix-render.test.ts`, `test/app/run.test.ts` (`ghost` skipped, deduped logins, concurrency bounded `<= 5`) | Pass |
| `REQ-05` (`AC-05.1`–`AC-05.5`) | `test/core/diff.test.ts` (normalized line-token Jaccard, lockfiles ignored, path-prefixed tokens, path fallback flagged partial, tie-break lower PR number, single-PR `null`) | Pass |
| `REQ-06` (`AC-06.1`–`AC-06.3`) | `test/core/matrix-render.test.ts` (deterministic sort, top-3 ready SHA compare links, `<2` ready fallback) | Pass |
| `REQ-07` (`AC-07.1`–`AC-07.4`) | `test/core/matrix-render.test.ts` (marker, Markdown/HTML/comment-closer escaping, `1 file`/`N files`, conditional footnotes, 100-PR `<= 60,000`-char ceiling) | Pass |
| `REQ-08` (`AC-08.1`–`AC-08.4`) | `test/app/run.test.ts` (actor-login canonical match, third-party bot & user marker ignored, `403` fallback, skip identical `PATCH`, below-threshold in-place `PATCH`), `test/github/octokit-adapter.test.ts` (comment pagination, `getActorLogin` `403` fallback) | Pass |
| `REQ-09` (`AC-09.1`–`AC-09.3`) | `test/app/run.test.ts` (idempotent second run), `README.md` (`concurrency: { group: pr-matrix, cancel-in-progress: false }`), fresh `typecheck`/`lint`/`build`/`test` all exit `0` | Pass |

## Review & Documentation Confirmation

- **Review verdict:** [review.md](review.md) `approved-after-fixes` — all blocking findings (`B1`–`B3`) and non-blocking hardening items (`N1`–`N7`) resolved in `3ffb4b0` and covered by passing tests.
- **Documentation impact:** `README.md` updated and consistent with verified behavior (Bun dev/CI toolchain, `node24` Action target, corrected GitHub API notes, safe minimal-permission workflow YAML with `workflows: [...]` and SHA-pin note).

## Live Dogfood Verification (`v0.1.1`)

Tested on `ishansing/pr-matrix` issue `#1` with two competing PRs (`#2`, `#3`, both referencing `Fixes #1`, 1 shared line out of 3 unique lines):

- **`workflow_run` run [`52586768789`](https://github.com/ishansing/pr-matrix/actions/runs/52586768789):** **success** in `6s` (`pr-matrix: issues=1 created=1 updated=0 unchanged=0 skipped=0`).
  - Rendered both PRs with `+3/-0 (1 file)`, `CI: passing`, `Nearest Match: #3 (33%)` / `#2 (33%)`, and direct three-dot commit-SHA compare link (`ab49361...91d0e8a`).
  - Verified **`UNK-11` resolved**: GraphQL `statusCheckRollup` succeeded under default `GITHUB_TOKEN` with `checks: read`, `statuses: read`, `pull-requests: read`, `issues: write`.
  - Verified **`UNK-12` resolved**: bundled `dist/index.js` ran cleanly on GitHub Actions' `node24` runtime (`ubuntu-26.04`).
- **Close & `workflow_dispatch` run [`52587090124`](https://github.com/ishansing/pr-matrix/actions/runs/52587090124):** **success** in `6s`. Updated the **same single comment** in place (comment count stayed `1`) to `No open competing PRs are currently linked to this issue.`
- **Platform finding (`pull_request_target`):** Runs `52586711297` and `52586721410` returned `startup_failure` (0 jobs) because GitHub restricts `pull_request_target` on public repos by default unless enabled in **Settings → Actions → General → Fork pull request workflows**. Removed `pull_request_target` from this repo's dogfood workflow and documented the opt-in requirement in `README.md`.
- **Cleanup:** Closed issue `#1`, PRs `#2`/`#3`, and deleted temporary branches `dogfood/pr-a`, `dogfood/pr-b`.

## Residual Open Items

- **`ASM-01`:** Omitted/truncated `patch` payload shape on real binary/huge files not exercised in the 3-line dogfood test (covered by fallback unit tests).
- **Historical slice notes:** `docs/work/ISSUE-001.md`–`ISSUE-004.md` retain original `npm`/`esbuild` wording as historical planning records; `decisions.md`, `spec.md`, `acceptance-criteria.md`, `architecture.md`, `ADR-0001`, and `README.md` reflect the Bun amendment.
