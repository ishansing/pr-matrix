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

## Residual Open Items (Non-Blocking for Offline MVP)

- **`UNK-11`:** Live verification of GraphQL `statusCheckRollup` permission behavior (`checks: read` + `statuses: read`) requires running the Action against a real GitHub repository with a real `GITHUB_TOKEN`.
- **`UNK-12`:** Local Node smoke test ran on Node `v26.13.1` (GitHub Actions uses `node24`; bundle compiled with `bun build --target=node`).
- **Historical slice notes:** `docs/work/ISSUE-001.md`–`ISSUE-004.md` retain original `npm`/`esbuild` wording as historical planning records; `decisions.md`, `spec.md`, `acceptance-criteria.md`, `architecture.md`, `ADR-0001`, and `README.md` reflect the Bun amendment.
