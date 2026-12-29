# pr-matrix

Competing PR triage matrix for GitHub issues flooded by multiple (often AI-generated) pull requests.

## Problem

When a popular issue opens, maintainers can receive 5-20 competing PRs referencing it within hours. GitHub only supports manual pairwise branch comparison (`compare/branch-A...branch-B`), making it slow to spot which PR is minimal, tested, and original versus duplicated or low-effort.

## MVP Scope

- Detect open PRs linked to the same issue (`Fixes #N`, `Closes #N`, `Resolves #N`, and timeline cross-references).
- Maintain a single auto-updated summary comment on the issue (identified by a hidden HTML marker) with a comparison table:
  - PR link and status (draft/ready)
  - Diff size (files changed, lines added/deleted)
  - Whether test files were touched
  - CI check status
  - Pairwise diff similarity against the other competing PRs
  - Time from issue creation to PR creation
  - Author's prior merged PR count in the repository
  - Direct GitHub compare links between top candidates
- Pure deterministic logic (no LLM required).
- Read/comment only — never auto-closes PRs or labels human authors as bots.

## Planned GitHub API & Events

- Events: `pull_request` (`opened`, `synchronize`, `reopened`, `closed`), `check_suite` (`completed`), optional `issue_comment` trigger.
- REST/GraphQL endpoints:
  - List/fetch PRs and files (`GET /repos/{owner}/{repo}/pulls/{pull_number}`, `/files`)
  - Check runs/status (`GET /repos/{owner}/{repo}/commits/{ref}/check-runs`)
  - Author repo history (`GET /search/issues?q=repo:{owner}/{repo}+type:pr+is:merged+author:{login}`)
  - Create/update summary comment (`POST/PATCH /repos/{owner}/{repo}/issues/.../comments`)
  - Issue timeline / closing-issue links via GraphQL `closingIssuesReferences`

## Status

Initialized — stack and implementation TBD.
