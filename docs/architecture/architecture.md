# pr-matrix Architecture

Phase: `itp-architecture`
Date: 2026-12-29
Source spec: [spec.md](../product/spec.md) (`REQ-01`–`REQ-09`)
Source decisions: [decisions.md](../product/decisions.md) (`DEC-01`–`DEC-14`)
Threat model: [pr-matrix-threat-model.md](pr-matrix-threat-model.md)

## Design Principles

Using the `codebase-design` vocabulary: keep **core** modules pure and **deep** (rich deterministic logic behind small interfaces), isolate GitHub API I/O behind a single **`GitHubPort` seam**, and keep the GitHub Actions entrypoint as a thin **adapter**. Zero runtime dependencies beyond `octokit`.

## Directory & Module Structure

```text
src/
  core/
    types.ts           # Domain types shared across core, github, and app
    keywords.ts        # Strict closing-keyword parser (ignores code fences & HTML comments)
    diff.ts            # Ignore list, test-file detector, patch tokenization, Jaccard + path fallback
    matrix.ts          # Deep module: computes metrics, similarity, ranking, top-3 compare links
    render.ts          # Sanitization, Markdown table/footer rendering, marker, 60k-char trim
  github/
    port.ts            # GitHubPort interface (external seam)
    queries.ts         # GraphQL query strings (closing issues, competing PRs, snapshot + rollup)
    octokit-adapter.ts # Production adapter implementing GitHubPort via octokit
  app/
    events.ts          # Input validation, event parsing, issue_comment authz, affected-issue resolver
    run.ts             # Deep orchestrator: event -> fetch -> buildMatrix -> render -> idempotent sync
  action/
    index.ts           # Thin Actions adapter reading process.env + GITHUB_EVENT_PATH
dist/
  index.js             # Single-file bun build --target=node bundle (runs.using: 'node24')
test/
  core/                # Pure unit tests (no mocks)
  app/                 # Integration tests using FakeGitHubAdapter
  smoke/               # Bundled dist/index.js smoke check
action.yml
package.json
tsconfig.json
biome.json
```

## Module Interfaces & Seams

### `src/core/` (pure, zero I/O, zero `octokit` imports)

| Module | Interface | Requirement Traceability |
|---|---|---|
| `keywords.ts` | `extractClosingIssueNumbers(body: string, repo: RepoRef): number[]` | `REQ-02`, `REQ-03` |
| `diff.ts` | `isIgnoredFile(path: string): boolean`, `isTestFile(path: string): boolean`, `computePairwiseSimilarity(prs: NormalizedPr[]): SimilarityMap` | `REQ-04`, `REQ-05` |
| `matrix.ts` | `buildMatrix(input: MatrixInput): MatrixResult` — aggregates per-PR effective diff stats, test detection, CI status rollup, elapsed time, pairwise nearest-peer similarity, deterministic sort, and top-3 ready compare links. | `REQ-04`, `REQ-05`, `REQ-06` |
| `render.ts` | `formatMarker(issueNumber: number): string`, `sanitizeMarkdownCell(text: string): string`, `renderMatrixComment(matrix: MatrixResult, opts: RenderOptions): string` (enforces `maxRows` and `<= 60,000` chars). | `REQ-07`, `REQ-08` |

### `src/github/port.ts` (External Seam)

Two real adapters satisfy `GitHubPort`: `OctokitAdapter` (production) and `FakeGitHubAdapter` (in-memory tests).

```ts
export interface GitHubPort {
  getPrClosingIssues(prNumber: number): Promise<{ body: string; issueNumbers: number[] }>;
  findOpenPrsByCommit(sha: string): Promise<number[]>;
  getIssueCompetingPrs(issueNumber: number): Promise<{ issueCreatedAt: string; prNumbers: number[] }>;
  getPullRequestSnapshot(prNumber: number): Promise<PullRequestRaw>;
  getPullRequestFiles(prNumber: number): Promise<{ files: DiffFile[]; truncated: boolean }>;
  getAuthorMergedPrCounts(logins: string[]): Promise<Map<string, MergedPrCount>>;
  listIssueComments(issueNumber: number): Promise<IssueComment[]>;
  createIssueComment(issueNumber: number, body: string): Promise<void>;
  updateIssueComment(commentId: number, body: string): Promise<void>;
}
```

### `src/app/` (Orchestration)

- `parseActionInputs(env: Record<string, string | undefined>): ActionConfig` — validates `github-token`, `min-prs`, `max-rows`, `command`, `issue-number` before any API call (`REQ-01`).
- `authorizeAndParseEvent(eventName: string, payload: unknown, config: ActionConfig): ParsedTrigger | null` — enforces `issue_comment` authorization (`OWNER`/`MEMBER`/`COLLABORATOR`, standalone command, non-PR issue) and extracts `changes.body.from` on `pull_request_target` (`edited`) (`REQ-01`, `REQ-02`).
- `runPrMatrix(config: ActionConfig, trigger: ParsedTrigger, github: GitHubPort): Promise<RunSummary>` — resolves affected issues, recomputes each issue's competing PRs from live state, fetches PR snapshots/files/author counts (deduplicated per unique login per run), renders comment, and executes idempotent marker-based `POST`/`PATCH`/skip (`REQ-02`–`REQ-09`).

### `src/action/index.ts` (Thin Actions Adapter)

Reads `process.env` (`INPUT_*`, `GITHUB_EVENT_NAME`, `GITHUB_EVENT_PATH`, `GITHUB_REPOSITORY`), constructs `OctokitAdapter`, calls `runPrMatrix`, logs non-fatal degradations via `::warning::`, and exits non-zero with `::error::` on fatal failures. No `@actions/core` or `@actions/github` dependency required.

## Data Flow

```mermaid
flowchart LR
  Event["GitHub Event"] --> Action["Action Adapter"]
  Action --> App["App Orchestrator"]
  App --> Port["GitHubPort Seam"]
  Port --> Octokit["OctokitAdapter"]
  Octokit --> GH["GitHub REST and GraphQL"]
  App --> Core["Pure Core Modules"]
  Core --> Render["Sanitized Comment Body"]
  Render --> Port
```

## Key Decisions & ADRs

- [ADR-0001](ADR/0001-typescript-node24-github-action.md) — TypeScript + Bun toolchain (`node24` Action bundle), `octokit` sole runtime dependency, `@biomejs/biome`, `bun test`.
- [ADR-0002](ADR/0002-github-port-seam-and-api-strategy.md) — `GitHubPort` seam, GraphQL `Issue.closedByPullRequestsReferences` + `CROSS_REFERENCED_EVENT`, `statusCheckRollup`, REST `/search/issues` with bounded retry & deduplication.
- [ADR-0003](ADR/0003-deterministic-similarity-and-comment-lifecycle.md) — Path-prefixed normalized line-token Jaccard with path fallback, deterministic ranking/compare links, idempotent marker comment lifecycle with 60,000-char ceiling.

## Rejected Alternatives

- **Hosted GitHub App / Probot server:** Rejected for MVP (`DEC-01`) to avoid hosting, webhook verification, and secret/key ops; core remains transport-agnostic so an App adapter can plug into `runPrMatrix` later.
- **Adding `@actions/core` & `@actions/github`:** Rejected — reading 5 inputs + `GITHUB_EVENT_PATH` takes ~20 lines of stdlib code and avoids pulling large transitive trees into `dist/index.js`.
- **GraphQL aliased `search` for author counts (MVP):** Deferred — REST `/search/issues?per_page=1` returns authoritative `total_count` and `incomplete_results` with simple `Retry-After` handling; batch via GraphQL only if repositories regularly exceed 30 unique competing authors per run.
- **Full `N × N` matrix or MinHash:** Rejected (`DEC-05`) — exact pairwise Jaccard on `k = 5–20` PRs is fast (`<= 190` pairs), and nearest-peer keeps comments legible.

## Requirement-to-Module Traceability

| Requirement | Primary Module(s) |
|---|---|
| `REQ-01` (Entrypoint, triggers, authz) | `src/action/index.ts`, `src/app/events.ts`, `action.yml` |
| `REQ-02` (Affected-issue resolution) | `src/app/events.ts`, `src/core/keywords.ts`, `src/github/octokit-adapter.ts` |
| `REQ-03` (Competing-PR detection) | `src/github/queries.ts`, `src/github/octokit-adapter.ts`, `src/core/keywords.ts` |
| `REQ-04` (Per-PR metrics collection) | `src/github/octokit-adapter.ts`, `src/core/diff.ts`, `src/core/matrix.ts` |
| `REQ-05` (Deterministic diff similarity) | `src/core/diff.ts` |
| `REQ-06` (Ranking & compare links) | `src/core/matrix.ts` |
| `REQ-07` (Rendering, sanitization, cap) | `src/core/render.ts` |
| `REQ-08` (Idempotent comment lifecycle) | `src/app/run.ts`, `src/github/octokit-adapter.ts` |
| `REQ-09` (Concurrency & error handling) | `src/app/run.ts`, `src/github/octokit-adapter.ts`, `README.md` |

## Testing & Tooling Strategy

- **Unit tests (`test/core/`):** Pure functions tested directly with `node:test` + `node:assert/strict` (no mocks).
- **Integration tests (`test/app/`):** Exercise `runPrMatrix` across the `GitHubPort` seam using `FakeGitHubAdapter` covering pagination, `changes.body.from`, `workflow_run` empty `pull_requests`, rate-limit fallback, sanitization, 60k-char cap, and idempotent `POST`/`PATCH`/skip behavior.
- **Build & smoke test (`test/smoke/`):** Run `bun build --target=node` bundle (`dist/index.js`) with fixture env/event files under Bun to verify bundling and `node24`-compatible APIs (`UNK-12`).
- **Checks:** `bun run typecheck` (`tsc --noEmit`), `bun run lint` (`biome check`), `bun test`, `bun run build` (`bun build`).
- **Bootstrap slice CI:** GitHub Actions workflow running typecheck, lint, test, and build on pushes and PRs.

## Remaining Technical Verifications

- `UNK-11`: Confirm `statusCheckRollup` permission requirement for `statuses: read` alongside `checks: read` against a real fine-grained token.
- `UNK-12`: Confirm `dist/index.js` runs without Node 26-only APIs (target `node` via `bun build --target=node` and verify with `node`).
