# pr-matrix Roadmap (Post-MVP)

Date: 2026-12-29
Baseline: MVP complete on `main` (`32884a0`, CI passing).
Sources: [decisions.md](decisions.md), [unknowns.md](unknowns.md), [assumptions.md](assumptions.md).

## Phase 1 — v0.1.1: Live Validation (Do First)

Validate the three remaining runtime unknowns against a real GitHub repository before adding new surface area.

| Item | Goal | Resolves | Smallest Plan |
| --- | --- | --- | --- |
| Live dogfood run | Run `pr-matrix` on a real issue with 2+ open competing PRs (at least one from a fork if feasible) | `UNK-11`, `UNK-12`, `ASM-01` | Add `.github/workflows/pr-matrix.yml` using `ishansing/pr-matrix@<sha>` with `permissions: { issues: write, pull-requests: read, checks: read, statuses: read }`, trigger `workflow_dispatch`, inspect comment output and Actions logs |
| Release tag & versioning | Let adopters pin a release tag alongside commit SHAs | Adoption | Cut `v0.1.0` + floating `v0` tag once live dogfood passes |

## Phase 2 — v0.2: High-Leverage Triage Features

Each item plugs cleanly into the existing `src/core/` + `GitHubPort` architecture with minimal new code.

### 1. Containment Score & Near-Duplicate Clusters (`core`)
- **Problem:** Jaccard similarity hides subset overlap (a 5-line fix inside a 500-line refactor scores ~1%), and 10 near-identical AI PRs still require scanning every row's nearest peer.
- **Scope:** Compute deterministic containment `|A ∩ B| / |A|` alongside Jaccard; group PRs with high similarity (e.g., `>= 80%`) into short deterministic cluster IDs (`C1`, `C2`).
- **Affected modules:** `src/core/diff.ts`, `src/core/matrix.ts`, `src/core/render.ts`.
- **Risk / check:** Low; pure core unit tests only. Keep table width compact.

### 2. Mergeability Signal (`github` + `core`)
- **Problem:** Two CI-passing PRs aren't equal if one already has merge conflicts against the base branch.
- **Scope:** Read `mergeable` (`MERGEABLE` / `CONFLICTING` / `UNKNOWN`) in `PR_SNAPSHOT_QUERY` and render cleanly (without failing or retrying aggressively on `UNKNOWN`); optionally factor into candidate ranking.
- **Affected modules:** `src/github/queries.ts`, `src/github/octokit-adapter.ts`, `src/core/types.ts`, `src/core/matrix.ts`, `src/core/render.ts`.
- **Risk / check:** Low; note GitHub computes `mergeable` lazily, so `UNKNOWN` must be treated neutrally.

### 3. Base-Branch Repo Config (`.github/pr-matrix.json`) (`app` + `github` + `core`)
- **Problem:** Repos with generated code (`*.pb.go`, `*.g.dart`, snapshots) or custom test paths can't extend the built-in ignore/test lists.
- **Scope:** Read optional JSON config from the **default branch only** (never from PR head — preserves `TM-001` trust boundary), avoiding any YAML parser dependency. Support `ignorePaths`, `testPaths`, and optional `minPrs` / `maxRows` defaults.
- **Affected modules:** `src/github/port.ts`, `src/github/octokit-adapter.ts`, `src/core/diff.ts`, `src/app/run.ts`.
- **Risk / check:** Medium (config validation + safe glob/regex matching without ReDoS); needs schema validation and threat-model update.

### 4. Batched Author Merged-PR Counts via GraphQL (`github`)
- **Problem:** REST `GET /search/issues` has a separate **30 req/min** authenticated limit, which a viral issue with 30+ unique authors can exhaust in one run.
- **Scope:** Benchmark/verify GraphQL `search(type: ISSUE, query: ...)` aliased `issueCount` parity (including `[bot]` logins, resolving `ASM-03`); batch lookups with REST fallback on failure.
- **Affected modules:** `src/github/octokit-adapter.ts`, `src/github/queries.ts`.
- **Risk / check:** Medium; verify secondary CPU/point cost before replacing REST outright.

### 5. Collapsible `<details>` Context Section (`core`)
- **Problem:** Maintainers occasionally want the pairwise scores among the top 3–5 candidates or a quick summary of rows omitted past `max-rows`.
- **Scope:** Add an optional collapsed `<details>` block beneath the footer while keeping total body `<= 60,000` chars.
- **Affected modules:** `src/core/render.ts`.
- **Risk / check:** Low; preserve escaping and comment-size budget tests.

## Phase 3 — v0.3+: Distribution & Scale

| Item | Trigger to Build | Notes |
| --- | --- | --- |
| Hosted GitHub App adapter | When adopters want zero-YAML install or hit Actions queue/rate limits | Reuse `runPrMatrix` + `GitHubPort` with `@octokit/webhooks` + `octokit` on Workers/Lambda; receives `check_suite` (`completed`) natively (resolves `UNK-10`) |
| GitHub Marketplace publishing | After `v0.2` stabilizes and live dogfood feedback lands | Add release workflow + polished example screenshot in `README.md` |

## Explicitly Out of Scope (Unchanged)

- Auto-closing PRs, adding/removing labels, or heuristic bot classification.
- LLM/AI inference inside the deterministic core.
- Reading workflow/config files from untrusted PR head branches.
