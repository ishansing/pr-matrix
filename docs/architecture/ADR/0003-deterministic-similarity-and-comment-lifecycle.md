# ADR-0003: Deterministic Similarity and Idempotent Comment Lifecycle

- Status: Accepted
- Date: 2026-12-29
- Traceability: `DEC-04`, `DEC-05`, `DEC-07`, `DEC-09`, `DEC-11`, `REQ-05`–`REQ-08`

## Context

Competing PR triage must remain pure, deterministic (no LLM), resilient to lockfile/formatting noise and missing `patch` payloads, safe against untrusted Markdown/HTML input, and free of duplicate comments or >65,536-character `422` errors.

## Decision

1. **Diff similarity:** Ignore built-in lockfiles and generated files from effective diff size and patch tokenization. Tokenize only added/removed content lines (excluding `+++`/`---`/`@@`), normalize whitespace runs, drop blank lines, and prefix each token with its normalized file path so identical lines in unrelated files do not collide. Compute exact **Jaccard similarity** $|A \cap B| / |A \cup B|$. When either PR has a non-ignored file missing `patch`, fall back to file-path Jaccard and mark the cell partial (`~XX%*`). Display each PR's nearest peer (tie-break by lower PR number).
2. **Ranking & compare links:** Sort ready before draft, then CI (`passing > pending > none > failing`), `touchesTests`, effective diff size ascending, `createdAt` ascending, PR number ascending. Emit three-dot commit-SHA compare links among up to the top 3 ready PRs.
3. **Comment lifecycle & budget:** Prefix comments with `<!-- pr-matrix:issue-{N} -->`. Scan all comment pages for the marker and treat the lowest comment `id` as canonical. Skip `PATCH` when the rendered body is byte-identical. When open PR count `< min-prs` and a canonical comment exists, `PATCH` it in place with the current count (never delete or leave stale rows). Escape untrusted text (`|`, `\n`, `-->`, `<`, `>`), cap rows at `max-rows` (default `30`), and trim lowest-ranked rows if body exceeds `60,000` characters.

## Alternatives Considered

- **MinHash / LSH:** Unnecessary approximation at `k = 5–20` PRs (`<= 190` pairs).
- **File-path Jaccard only:** Marks unrelated fixes in the same file as `100%` similar.
- **Unprefixed line tokens:** Causes boilerplate lines (`return null;`, `}`) across different files to falsely inflate similarity.
- **Deleting comments below `min-prs`:** Loses context/history and requires extra `DELETE` semantics.

## Consequences

- Deterministic, reproducible scores and compare links across runs.
- Safe Markdown rendering under adversarial PR titles/logins.
- Zero duplicate comments or comment-churn edits on repeated events.
