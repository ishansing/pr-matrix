# Changelog

All notable changes to `pr-matrix` are documented in this file.

## [1.1.0] - 2027-01-01

### Added
- Self-hosted GitHub App HTTP webhook server (`src/app/server.ts`, `bun run start:app`) using `node:http` and `octokit`'s built-in `App` installation auth (zero new runtime dependencies).
- `GET /healthz` and `POST /webhook` with a 5 MB body cap (returning HTTP `413` without dropping the connection) and constant-time `X-Hub-Signature-256` verification.

## [1.0.0] - 2026-12-31

### Changed
- Graduated the GitHub Action interface, comment format, and `.github/pr-matrix.json` schema to stable `v1` (`ishansing/pr-matrix@v1`).

## [0.2.2] - 2026-12-31

### Added
- MIT `LICENSE` and `CHANGELOG.md`.
- Constant-time `verifyWebhookSignature` (`X-Hub-Signature-256` HMAC-SHA256) in `src/app/webhook.ts`.
- Live `v0.2.1` dogfood verification confirming binary `patch` omission (`ASM-01`) and asymmetric containment (`% in`).

## [0.2.1] - 2026-12-30

### Added
- Library-level GitHub App webhook adapter (`src/app/webhook.ts`) supporting `check_suite` (`completed`) with forked-PR `head_sha` fallback.
- `README.md` example summary comment and v0.2 feature documentation.

### Fixed
- Enforce directory boundaries on `**/` globstar patterns in `.github/pr-matrix.json` (`matchesGlob`).
- Preserve existing matrix comments instead of overwriting with "No open competing PRs" when transient PR fetch failures drop usable counts below `minPrs`.
- Isolate per-PR fetch failures and retry rate-limited (`429`/secondary `403`) GraphQL, files, comments, and commit-PR requests.
- Prevent duplicate-comment loops when actor-owned marker comments return `403`.
- Prioritize issues removed from `previousBody` before the 10-issue per-event cap.
- Skip `POST` when issue comments are truncated at 50 pages (5,000 comments) without finding an actor comment.
- Skip REST `/search/issues` fan-out when a batched GraphQL author-count query stays rate-limited.
- Include the `CN` footnote when duplicate clusters exist only inside omitted rows.
- Use `realpathSync` in `src/action/index.ts` so symlinked Node invocations execute `main()`.
- Check UTF-8 byte length instead of UTF-16 code units for the `.github/pr-matrix.json` 16 KB limit.

## [0.2.0] - 2026-12-30

### Added
- Asymmetric diff containment (`% in`) and deterministic near-duplicate cluster badges (`[C1]`, `[C2]`).
- Mergeability status (`ready (conflict)` / `draft (conflict)`, neutral `unknown`).
- Optional default-branch `.github/pr-matrix.json` config (`ignorePaths`, `testPaths`, `minPrs`, `maxRows`) with `O(n*m)` non-regex glob matching.
- Batched parameterized GraphQL author merged-PR counts (verified parity with REST on `cli/cli`) with REST fallback.
- Collapsible `<details>` section for near-duplicate clusters and omitted PR links.

## [0.1.0] - 2026-12-29

### Added
- Initial deterministic competing-PR triage matrix GitHub Action (`node24` bundle built with Bun `1.5.0`, sole runtime dependency `octokit`).
- Live dogfood verification on GitHub Actions (`statusCheckRollup` permissions, single-comment idempotency, close + `workflow_dispatch` update).
