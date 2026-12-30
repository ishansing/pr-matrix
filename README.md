# pr-matrix

Competing PR triage matrix for GitHub issues flooded by multiple (often AI-generated) pull requests.

## What It Does

When an issue accumulates competing open pull requests, `pr-matrix` posts and maintains a single auto-updated summary comment (identified by `<!-- pr-matrix:issue-{N} -->`) with:

- PR link, sanitized title, and status (`ready` / `draft`)
- Author login (verbatim, including GitHub `[bot]` suffixes) and prior merged PR count (`n/a` for `ghost`, `≥N` when capped/incomplete)
- Effective diff size (`+additions/-deletions`, file count, excluding built-in lockfiles/generated files; flags GitHub's 3,000-file cap)
- Whether test files were touched (built-in patterns across JS/TS, Go, Python, Java, Ruby)
- CI check status (`passing` / `pending` / `none` / `failing`) via GraphQL `statusCheckRollup`
- Nearest competing PR by exact path-prefixed line-token Jaccard similarity (file-path fallback flagged when patches are omitted)
- Elapsed time from issue creation to PR creation
- Direct three-dot commit-SHA compare links between up to the top 3 ready candidates

Pure deterministic logic — no LLM required, read/comment only (never auto-closes PRs or heuristically labels human authors as bots).

## Safe Workflow Setup (GitHub Actions)

> **Security note:** Never check out or execute untrusted PR head code inside `pull_request_target` or `workflow_run` jobs, and never interpolate untrusted event fields (`${{ github.event.pull_request.title }}`, branch names, bodies) into `run:` shell commands.
>
> **Note on `pull_request_target`:** GitHub restricts `pull_request_target` on public repositories by default (`startup_failure` with 0 jobs until enabled under **Settings → Actions → General → Fork pull request workflows**). `workflow_run`, `issue_comment`, and `workflow_dispatch` work without changing that setting; add `pull_request_target` below if you enable it and want instant updates on PR open/edit/close before CI completes.

```yaml
name: pr-matrix

on:
  pull_request_target:
    types: [opened, synchronize, reopened, closed, ready_for_review, converted_to_draft, edited]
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

jobs:
  triage:
    runs-on: ubuntu-latest
    steps:
      - uses: <owner>/pr-matrix@<commit-sha> # pin to a commit SHA in production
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
| `issue-number` | `""` | Optional manual override (e.g. `workflow_dispatch`) |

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

- `ignorePaths` / `testPaths`: additive glob patterns (`*` matches within a segment, `**` crosses `/`), max 50 entries, max 128 chars each.
- `minPrs` / `maxRows`: positive integers overriding Action defaults when present.
- Invalid JSON or schema errors log a non-fatal warning and fall back to defaults.

## GitHub API Notes

- **Linkage:** Unions GraphQL `Issue.closedByPullRequestsReferences` (`includeClosedPrs: false`, `excludeUserLinked: false`) with open same-repo PRs from `Issue.timelineItems` (`CROSS_REFERENCED_EVENT`) whose body contains a strict closing keyword (`Fixes`/`Closes`/`Resolves #N`), catching non-default target branches while ignoring casual mentions.
- **CI updates:** Uses `workflow_run` (`types: [completed]`) because GitHub Actions suppresses `check_suite` triggers for Actions-created check suites; reads CI status via GraphQL `statusCheckRollup` (covers both check runs and legacy commit statuses).
- **Files & author history:** Paginates `GET /repos/{owner}/{repo}/pulls/{pull_number}/files` (`per_page=100`, up to GitHub's 3,000-file ceiling) and deduplicates author merged counts via `GET /search/issues?per_page=1` with bounded `Retry-After` handling.
- **Comments:** Paginates issue comments, selects the oldest bot-authored marker match, skips `PATCH` when unchanged, and updates in place below `min-prs` rather than leaving stale rows.

## Local Development

Uses [Bun](https://bun.sh) (`>= 1.2`) for package management, bundling (`--target=node`), and tests. The built `dist/index.js` targets `node24` for GitHub Actions compatibility.

```bash
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run build
bun test
```

## Documentation & Architecture

- [Specification](docs/product/spec.md) & [Acceptance Criteria](docs/product/acceptance-criteria.md)
- [Architecture](docs/architecture/architecture.md), [ADRs](docs/architecture/ADR/), & [Threat Model](docs/architecture/pr-matrix-threat-model.md)
- [Research](docs/product/research.md) & [Decisions](docs/product/decisions.md)
