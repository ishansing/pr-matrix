# pr-matrix

Competing PR triage matrix for GitHub issues flooded by multiple (often AI-generated) pull requests.

## What It Does

When an issue accumulates competing open pull requests, `pr-matrix` posts and maintains a single auto-updated summary comment (identified by `<!-- pr-matrix:issue-{N} -->`) with:

- PR link, sanitized title, and status (`ready` / `draft`, plus `(conflict)` when GitHub reports merge conflicts; lazy `UNKNOWN` mergeability is treated neutrally)
- Author login (verbatim, including GitHub `[bot]` suffixes) and prior merged PR count (batched via parameterized GraphQL search with REST fallback; `n/a` for `ghost`, `≥N` when capped)
- Effective diff size (`+additions/-deletions`, file count, excluding built-in lockfiles/generated files; flags GitHub's 3,000-file cap)
- Whether test files were touched (built-in patterns across JS/TS, Go, Python, Java, Ruby)
- CI check status (`passing` / `pending` / `none` / `failing`) via paginated GraphQL `statusCheckRollup`
- Nearest competing PR by exact path-prefixed line-token Jaccard similarity (with asymmetric `% in` subset containment when a small PR sits inside a larger PR, file-path fallback flagged when patches are omitted, and deterministic `[C1]`/`[C2]` near-duplicate cluster badges at `≥ 80%`)
- Elapsed time from issue creation to PR creation
- Direct three-dot commit-SHA compare links between up to the top 3 ready candidates
- Collapsible `<details>` section summarizing near-duplicate clusters and omitted PR links (rendered only when triggered, always staying within `60,000` characters)

Pure deterministic logic — no LLM required, read/comment only (never auto-closes PRs or heuristically labels human authors as bots).

### Example Summary Comment

```markdown
<!-- pr-matrix:issue-1 -->
### Competing PR Matrix (2 open)

| PR | Status | Author | Merged PRs | Diff | Tests | CI | Nearest Match | Opened |
| --- | --- | --- | ---: | --- | --- | --- | --- | ---: |
| [#2](https://github.com/owner/repo/pull/2) Fix parser edge case | ready | alice | 4 | +3/-1 (1 file) | yes | passing | #3 (85%) [C1] | +12m |
| [#3](https://github.com/owner/repo/pull/3) Alternative parser fix | ready (conflict) | bob | 0 | +3/-1 (1 file) | no | pending | #2 (85%) [C1] | +28m |

**Top candidate comparisons:** [#2 vs #3](https://github.com/owner/repo/compare/aaa1111...bbb2222)

`CN` Near-duplicate cluster (≥80% exact diff similarity).

<details>
<summary>Additional details</summary>

Near-duplicate clusters:
- **C1:** #2, #3

</details>

_Automated deterministic triage via `pr-matrix` (read/comment only)._
```

## Safe Workflow Setup (GitHub Actions)

> **Security note:** Never check out or execute untrusted PR head code inside `pull_request_target` or `workflow_run` jobs, and never interpolate untrusted event fields (`${{ github.event.pull_request.title }}`, branch names, bodies) into `run:` shell commands.
>
> **Note on `pull_request_target`:** GitHub restricts `pull_request_target` on public repositories by default (`startup_failure` with 0 jobs until enabled under **Settings → Actions → General → Fork pull request workflows**). `workflow_run`, `issue_comment`, and `workflow_dispatch` work without changing that setting; add `pull_request_target` below if you enable it and want instant updates on PR open/edit/close before CI completes.

```yaml
name: pr-matrix

on:
  workflow_run:
    workflows: ["CI"] # list your repo's CI workflow name(s)
    types: [completed]
  issue_comment:
    types: [created]
  workflow_dispatch:
    inputs:
      issue-number:
        description: Issue number to refresh
        required: true

concurrency:
  group: pr-matrix
  cancel-in-progress: false

permissions:
  issues: write
  pull-requests: read
  checks: read
  statuses: read
  # contents: read # optional — only needed if using .github/pr-matrix.json

jobs:
  triage:
    runs-on: ubuntu-latest
    steps:
      - uses: ishansing/pr-matrix@v1 # or pin to a full commit SHA
        with:
          github-token: ${{ github.token }}
          issue-number: ${{ inputs.issue-number }}
```

## Action Inputs

| Input | Default | Description |
| --- | --- | --- |
| `github-token` | `${{ github.token }}` | Token with `issues: write`, `pull-requests: read`, `checks: read`, `statuses: read` |
| `min-prs` | `2` | Minimum open competing PRs before creating a new summary comment |
| `max-rows` | `30` | Maximum PR rows rendered (hard-trimmed to keep total length `<= 60,000` chars) |
| `command` | `/pr-matrix` | Standalone issue-comment command restricted to `OWNER`/`MEMBER`/`COLLABORATOR` |
| `issue-number` | `""` | Optional manual override (only active on `workflow_dispatch`) |

## Optional Repository Config (`.github/pr-matrix.json`)

Add an optional JSON file on the **default branch** (PR head copies are never read) to extend built-in patterns or override defaults. Add `contents: read` to workflow `permissions:` if you use it; without `contents: read` or when absent, `pr-matrix` falls back cleanly to built-in defaults.

```json
{
  "ignorePaths": ["**/*.pb.go", "src/generated/**"],
  "testPaths": ["**/e2e/**"],
  "minPrs": 2,
  "maxRows": 30
}
```

- `ignorePaths` / `testPaths`: additive glob patterns (`*` matches within a segment, `**` crosses `/`, `**/` respects directory boundaries), max 50 entries, max 128 chars each.
- `minPrs` / `maxRows`: positive integers overriding Action defaults when present.
- Invalid JSON or schema errors log a non-fatal warning and fall back to defaults.

## GitHub App / Webhook Server

For hosted webhook deployments (zero-YAML installation, native `check_suite` `completed` events including forked-PR `head_sha` fallback, and per-installation rate limits), run the built-in HTTP server (`src/app/server.ts`):

```bash
GITHUB_APP_ID=... GITHUB_PRIVATE_KEY=... GITHUB_WEBHOOK_SECRET=... PORT=3000 bun run start:app
```

- Endpoints: `GET /healthz` (`200`) and `POST /webhook` (5 MB body cap, constant-time `X-Hub-Signature-256` HMAC-SHA256 verification via `verifyWebhookSignature`).
- Reuse `createWebhookServer`, `verifyWebhookSignature`, or `handleWebhookEvent` directly in custom Node, Bun, Workers, or Lambda handlers.

## GitHub API Notes

- **Linkage:** Unions GraphQL `Issue.closedByPullRequestsReferences` (`includeClosedPrs: false`, `excludeUserLinked: false`) with open same-repo PRs from `Issue.timelineItems` (`CROSS_REFERENCED_EVENT`) whose body contains a strict closing keyword (`Fixes`/`Closes`/`Resolves #N`), catching non-default target branches while ignoring casual mentions.
- **CI updates:** Uses `workflow_run` (`types: [completed]`) because GitHub Actions suppresses `check_suite` triggers for Actions-created check suites; reads CI status via paginated GraphQL `statusCheckRollup` (covers both check runs and legacy commit statuses).
- **Files & author history:** Paginates `GET /repos/{owner}/{repo}/pulls/{pull_number}/files` (`per_page=100`, up to GitHub's 3,000-file ceiling) and batches author merged counts via parameterized GraphQL `search` (`issueCount`, chunked at 10) with REST `GET /search/issues?per_page=1` fallback (note: GraphQL `issueCount` does not expose REST's `incomplete_results` flag on timed-out searches).
- **Comments:** Paginates issue comments, matches the oldest comment authored by the authenticated actor (`getActorLogin()`), skips `PATCH` when unchanged, and updates in place below `min-prs` rather than leaving stale rows.

## Local Development

Uses [Bun](https://bun.sh) (`1.5.0` pinned in CI) for package management, bundling (`--target=node`), and tests. The built `dist/index.js` targets `node24` for GitHub Actions compatibility.

```bash
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run build
bun test
```

## Documentation & Architecture

- [Specification](docs/product/spec.md), [Acceptance Criteria](docs/product/acceptance-criteria.md), & [Roadmap](docs/product/roadmap.md)
- [Architecture](docs/architecture/architecture.md), [ADRs](docs/architecture/ADR/), & [Threat Model](docs/architecture/pr-matrix-threat-model.md)
- [Research](docs/product/research.md) & [Decisions](docs/product/decisions.md)
- [Changelog](CHANGELOG.md) & [MIT License](LICENSE)
