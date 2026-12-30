# pr-matrix Threat Model

Date: 2026-12-29
Phase: `itp-architecture` (`security-threat-model`)
Scope: Design-stage threat model grounded in `docs/product/spec.md`, `docs/product/decisions.md`, and `docs/architecture/architecture.md` (greenfield repo — no application code yet).

## Executive summary

`pr-matrix` is a read/comment-only GitHub Action that processes untrusted pull-request and comment events from public repositories using `pull_request_target`, `workflow_run`, and optional `issue_comment` triggers with write permission to issues (`issues: write`). The highest-risk themes are **(1) privilege escalation / code execution in base-repo context** if a workflow checks out fork code or interpolates untrusted event fields in shell steps, **(2) Markdown/HTML injection or comment-marker spoofing** via malicious PR titles, bodies, or comments, and **(3) API rate-limit / comment-spam denial of service** from unauthenticated/external event bursts.

## Scope and assumptions

- **In-scope:** Action runtime (`src/action/`, `src/app/`, `src/github/`, `src/core/`), `action.yml`, bundled `dist/index.js`, and documented caller workflow configuration (`README.md`).
- **Out-of-scope:** GitHub's own infrastructure/API availability, future hosted GitHub App server (deferred in `DEC-01`), repository branch protection settings outside the action.
- **Explicit assumptions (to confirm during architecture review):**
  1. Target repositories include **public** repos accepting PRs from untrusted external forks.
  2. The Action runs strictly with `GITHUB_TOKEN` scoped to `issues: write`, `pull-requests: read`, `checks: read`, `statuses: read` (no PATs, no `contents: write`, no deployment secrets).
  3. No sensitive data/PII beyond public GitHub metadata is processed or stored.
  4. The Action performs **zero** disk writes beyond reading `GITHUB_EVENT_PATH` and makes outbound HTTPS calls only to the configured GitHub API origin.
- **Open questions affecting risk ranking:**
  - `UNK-11`: Confirm fine-grained `GITHUB_TOKEN` / App behavior for `statusCheckRollup` (`statuses: read` requirement).
  - Whether adopters run the Action alongside other secrets in the same workflow file (increases blast radius of `pull_request_target` / `workflow_run` misconfiguration).

## System model

### Primary components
- **Caller GitHub Actions workflow** (operator-controlled YAML in target repo).
- **Action adapter (`src/action/index.ts`)**: Reads env inputs and `GITHUB_EVENT_PATH` JSON, invokes orchestrator, emits log annotations.
- **App orchestrator (`src/app/events.ts`, `src/app/run.ts`)**: Validates inputs, enforces `issue_comment` authorization, resolves affected issues, syncs comments.
- **Pure core (`src/core/`)**: Deterministic keyword parsing, diff similarity, ranking, Markdown sanitization/rendering.
- **GitHub adapter (`src/github/octokit-adapter.ts`)**: Sends authenticated REST/GraphQL requests to GitHub API.

### Data flows and trust boundaries
- **External Fork Contributor → GitHub Events / PR Metadata / Diffs**:
  - Data: PR titles, bodies (closing keywords), branch names, file paths, unified patch hunks, author logins, issue comments.
  - Channel: GitHub webhook event JSON (`GITHUB_EVENT_PATH`) and REST/GraphQL HTTPS responses.
  - Security guarantees: GitHub authenticates webhook delivery; payload contents are **attacker-controlled untrusted text**.
  - Validation: `events.ts` validates input types/bounds and `issue_comment` authorization; `keywords.ts` strips fenced code blocks and HTML comments before regex matching; `render.ts` escapes Markdown/HTML.
- **GitHub Actions Runner → `pr-matrix` (`dist/index.js`)**:
  - Data: `GITHUB_TOKEN` (scoped), `INPUT_*` config, `GITHUB_EVENT_PATH`.
  - Channel: Process environment and runner local filesystem.
  - Security guarantees: Base-repo execution context on `pull_request_target` / `workflow_run`.
  - Validation: Strict integer/string input checks before API calls.
- **`pr-matrix` → GitHub API (Issue Comment Write)**:
  - Data: Rendered Markdown table + `<!-- pr-matrix:issue-N -->` marker.
  - Channel: HTTPS via `octokit` authenticated with `GITHUB_TOKEN`.
  - Security guarantees: `issues: write` permission only; TLS.
  - Validation: Hard `60,000`-char ceiling, marker-comment matching, sanitized cells.

#### Diagram
```mermaid
flowchart TD
  subgraph UntrustedZone["Untrusted External Input"]
    ForkUser["Fork Contributor"]
  end
  subgraph GitHubZone["GitHub Platform"]
    GHAPI["GitHub REST and GraphQL"]
    GHEvent["Event Payload"]
  end
  subgraph RunnerZone["Base Repo Actions Runner"]
    Workflow["Caller Workflow"]
    Action["pr-matrix Bundle"]
    Core["Pure Core and Sanitizer"]
  end
  ForkUser -->|opens PR or comments| GHAPI
  GHAPI --> GHEvent
  GHEvent --> Workflow
  Workflow --> Action
  Action --> Core
  Core -->|sanitized body| Action
  Action -->|HTTPS with scoped token| GHAPI
```

## Assets and security objectives

| Asset | Why it matters | Security objective (C/I/A) |
|---|---|---|
| `GITHUB_TOKEN` | Grants `issues: write` (and any misconfigured extra scopes) on the base repository | C, I |
| Base-repo runner integrity | Compromised runner could push commits, alter issues, or exfiltrate secrets | C, I |
| Issue summary comment integrity | Maintainers rely on matrix accuracy and links; spoofed/injected output misleads triage | I |
| GitHub API rate-limit quota | Exhaustion blocks `pr-matrix` and other repo automation using shared quotas | A |
| Maintainer trust & workflow logs | Misleading errors or spoofed workflow commands (`::set-output`, `::error::`) pollute logs | I, A |

## Attacker model

### Capabilities
- Open/edit/close unlimited PRs from a public fork targeting any issue, with arbitrary titles, bodies, branch names, file names, and diff contents.
- Trigger `workflow_run` completions by pushing commits to a fork PR branch.
- Post arbitrary comments on public issues (cannot spoof `author_association` or modify repo workflow files).
- Craft huge diffs (up to 3,000 files), repeated closing keywords (`Fixes #1 ... Fixes #999`), or pathological regex inputs in PR bodies.

### Non-capabilities
- Cannot modify the base repository's workflow YAML or `dist/index.js`.
- Cannot forge `author_association: OWNER | MEMBER | COLLABORATOR` or bypass GitHub authentication on `GITHUB_TOKEN`.
- Cannot inject code into `pr-matrix` at runtime unless the caller workflow checks out fork code or interpolates event fields in shell steps.

## Entry points and attack surfaces

| Surface | How reached | Trust boundary | Notes | Evidence (planned path / spec) |
|---|---|---|---|---|
| Caller workflow YAML triggers | `pull_request_target`, `workflow_run`, `issue_comment` | Fork → Base Runner | Misconfiguration (checking out PR head or `${{ }}` in `run:`) leads to RCE/token theft | `docs/product/spec.md` (`REQ-01`), `README.md` |
| Action inputs (`INPUT_*`) | Workflow `with:` block | Operator → Action | Must validate numeric bounds before API calls | `src/app/events.ts`, `REQ-01` |
| PR body & `changes.body.from` | Fork PR open/edit | Fork → Parser | Keyword regex ReDoS or mass issue-refresh fan-out (`Fixes #1..#500`) | `src/core/keywords.ts`, `REQ-02` |
| PR title, login, file paths, patches | GitHub API responses | Fork → Renderer | Markdown table break, HTML/JS/image injection, `-->` comment breakout, `65,536`-char overflow | `src/core/render.ts`, `REQ-07` |
| Issue comment trigger & marker lookup | Public issue comments | External User → Action | Unauthorized `/pr-matrix` trigger; fake `<!-- pr-matrix:issue-N -->` marker spoofing | `src/app/events.ts`, `src/app/run.ts`, `REQ-01`, `REQ-08` |
| Workflow log annotations | `console.log` / `::warning::` | Fork → Runner Log | Newline/command injection into Actions workflow commands if untrusted text logged raw | `src/action/index.ts`, `REQ-09` |

## Top abuse paths

1. **Workflow RCE / Token Theft via Fork Checkout:** Attacker opens a fork PR modifying build scripts → adopter mistakenly adds `actions/checkout` with `ref: github.event.pull_request.head.sha` in a `pull_request_target` workflow → runner executes attacker code with `issues: write` (or extra secrets).
2. **Script / Expression Injection in Caller Workflow:** Attacker sets PR title or branch name to shell metacharacters → adopter interpolates `${{ github.event.pull_request.title }}` inside a `run:` block → arbitrary shell command runs in base-repo context.
3. **Marker Spoofing & Comment Hijacking:** Attacker posts a comment on an issue containing `<!-- pr-matrix:issue-42 -->` *before* the bot creates its matrix → if `pr-matrix` trusts any comment containing the marker without checking author/id, it tries to `PATCH` an attacker's comment (fails with `403`, blocking updates) or renders stale/spoofed output.
4. **Markdown / HTML Comment Injection:** Attacker crafts a PR title containing `| [click](javascript:...) | --> <img src=x onerror=...> \n` → breaks Markdown table formatting, closes HTML comments, or injects deceptive links/images into the issue thread.
5. **Issue Fan-Out / Rate-Limit Exhaustion (DoS):** Attacker opens a PR whose body lists `Fixes #1 Fixes #2 ... Fixes #200` → `pr-matrix` triggers full metric collection across 200 issues in one run, exhausting REST `/search/issues` (30 req/min) and GraphQL quotas.
6. **Unauthorized `/pr-matrix` Comment Spam:** External user posts `/pr-matrix` repeatedly on popular issues → if `author_association` check or non-PR check is bypassed, action wastes runner minutes and API quota.
7. **Actions Workflow Command Injection:** Attacker includes `\n::error::...` or `\n::add-mask::...` in a PR field or branch name logged directly by `src/action/index.ts` → forges annotations or masks log output.

## Threat model table

| Threat ID | Threat source | Prerequisites | Threat action | Impact | Impacted assets | Existing controls (evidence) | Gaps | Recommended mitigations | Detection ideas | Likelihood | Impact severity | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TM-001 | Fork contributor | Caller workflow checks out fork code or uses `${{ }}` in `run:` | Execute arbitrary code inside `pull_request_target` or `workflow_run` job | Token theft, repo/issue tampering | `GITHUB_TOKEN`, base-repo runner | Spec forbids fork checkout & shell interpolation (`REQ-01`, `DEC-10`) | Relies on adopter copying safe workflow YAML | Provide copy-paste minimal-permission workflow in `README.md` with explicit warning; never use `run:` with untrusted `${{ }}`; keep `action.yml` pure JS (`node24`) | Code review/CI check on example workflow using `actionlint`/grep for `head.sha` | Medium | High | High |
| TM-002 | External GitHub user | Attacker comments `<!-- pr-matrix:issue-N -->` before bot posts | Hijack canonical comment selection via spoofed hidden marker | `PATCH` fails (`403`) or updates wrong comment, breaking triage updates | Summary comment integrity, availability | Marker lookup planned (`REQ-08`) | `REQ-08` checks marker text only, **not** comment author (`viewerCanUpdate` / bot login) | Filter canonical comment candidates to comments authored by the bot/token actor (`user.type === 'Bot'` or matching `github-actions[bot]` / authenticated login) or fall back to creating a new comment if `PATCH` returns `403` | Log warning when marker comment exists from an unexpected author | Medium | Medium | Medium |
| TM-003 | Fork contributor | Attacker crafts PR title/login/path with Markdown/HTML control chars | Inject `\|`, `\n`, `-->`, HTML tags, or fake links into rendered table | Broken matrix, deceptive phishing links in issue comment | Summary comment integrity | `sanitizeMarkdownCell` required (`REQ-07`, `AC-07.2`) | Exact escaping rules not yet implemented | Strip control chars/newlines, escape `\|`, `\`, `<`, `>`, `[`, `]`, replace `-->` with `- ->`, avoid rendering raw PR body or patch text in comments | Unit tests with adversarial title/path/login payloads | High | Medium | Medium |
| TM-004 | Fork contributor | Attacker lists dozens/hundreds of `Fixes #N` refs in one PR body | Fan-out refresh across many issues in a single event | Exhausts 30 req/min Search quota and runner minutes | GitHub API quota, availability | Deduplication per issue/author (`REQ-02`, `REQ-04`), bounded retry | No per-event cap on affected issues from a single PR body | Cap affected issues refreshed per PR event (e.g., max `10` issues, warn on overflow) and ensure `keywords.ts` uses linear-time regexes (no nested quantifiers) | Warn in workflow log when a PR references `> 10` issues | Medium | Medium | Medium |
| TM-005 | External GitHub user | Public issue with `issue_comment` trigger enabled | Spam `/pr-matrix` comments or run command on PR thread | Wasted API quota and Actions minutes | API quota, availability | `author_association` allowlist (`OWNER`/`MEMBER`/`COLLABORATOR`) and issue-only check (`REQ-01`) | None if strictly enforced before API calls | Verify `!payload.issue.pull_request`, exact trimmed line match, and `author_association` allowlist as first step in `events.ts` | Log skipped unauthorized commands at debug/info level | Low | Low | Low |
| TM-006 | Fork contributor | Attacker supplies huge PR (3,000 files) or 100 PRs with long titles | Exceed 65,536-char comment limit (`422`) or stall diff tokenization | Failed comment updates; high CPU in Action runner | Availability, summary comment | 3,000-file cap (`REQ-04`), `max-rows: 30`, `60,000`-char ceiling (`REQ-07`) | Large single-file patches could still consume memory/CPU if unbounded | Cap per-PR tokenized lines or patch bytes defensively and enforce `60,000`-char trim loop; test with 100 synthetic PRs | Warning annotation when `filesTruncated` or rows omitted | Low | Medium | Low |
| TM-007 | Fork contributor | Attacker puts `\n::error::` or control sequences in PR metadata logged to stdout | Inject GitHub Actions workflow commands into logs | Spoofed annotations/masks in Actions UI | Workflow log integrity | None yet specified for log helper | `src/action/index.ts` not yet written | Escape `%`, `\r`, `\n` (`%25`, `%0D`, `%0A`) in any text passed to `::warning::` / `::error::` | Unit test log formatter with newline/command injection input | Low | Low | Low |
| TM-008 | Supply-chain / dependency | Compromised transitive dependency in `dist/index.js` | Execute malicious code with `GITHUB_TOKEN` during Action run | Token abuse / comment spam | `GITHUB_TOKEN`, base-repo runner | Sole runtime dependency (`octokit`) (`ADR-0001`), lockfile committed | Dependencies not yet audited | Commit `bun.lock`, run `bun pm` / audit checks in CI, consider rebuilding `dist/index.js` deterministically in CI | CI check verifying frozen lockfile integrity and clean bundle | Low | High | Medium |
| TM-009 | Maintainer config / PR tampering | Malicious or malformed `.github/pr-matrix.json` | Read attacker-controlled config from PR head or trigger regex ReDoS | Altered diff metrics or runner CPU stall | Summary comment integrity, runner availability | `getRepoConfig` omits `ref` (default branch only); `parseRepoConfig` caps bytes/patterns/lengths; `matchesGlob` is iterative non-regex `O(n*m)` | Requires `contents: read` permission when used | Keep `ref` omitted, validate strict JSON schema, degrade `403`/parse errors to warning + defaults | Unit tests for pathological globs and schema bounds (`test/core/config.test.ts`) | Low | Low | Low |

## Criticality calibration

- **Critical:** Remote code execution or secret exfiltration achievable directly through `pr-matrix`'s own code against a default-configured repo (e.g., `eval`/subprocess of PR data).
- **High:** Misconfiguration-enabled or code-enabled token abuse / runner compromise in `pull_request_target` / `workflow_run` context (e.g., `TM-001`).
- **Medium:** Comment integrity compromise, marker hijacking/DoS, or API quota exhaustion achievable by any external GitHub user (`TM-002`, `TM-003`, `TM-004`, `TM-008`).
- **Low:** Noisy/bounded degradation, log annotation spoofing, or issues already mitigated by strict gating (`TM-005`, `TM-006`, `TM-007`).

## Focus paths for security review

| Path | Why it matters | Related Threat IDs |
|---|---|---|
| `README.md` (workflow example) | Primary source of `pull_request_target` / `workflow_run` permissions and zero-checkout safety | TM-001 |
| `src/app/events.ts` | Input validation, `issue_comment` authorization, and affected-issue cap | TM-004, TM-005 |
| `src/core/keywords.ts` | Regex safety (ReDoS) and stripping code fences / HTML comments | TM-004 |
| `src/core/render.ts` | Markdown/HTML sanitization, marker safety, and 60,000-char ceiling | TM-003, TM-006 |
| `src/app/run.ts` | Canonical marker-comment selection (defend against spoofed comments) and idempotent sync | TM-002 |
| `src/action/index.ts` | Env/event parsing and escaping Actions workflow-command annotations | TM-007 |
| `bun.lock` & `dist/index.js` | Minimal dependency surface and bundle integrity | TM-008 |

## Notes on use

Update this threat model if `pr-matrix` later adds a hosted GitHub App webhook server, custom config files, or any write permissions beyond `issues: write`. Note `TM-002` (author check on canonical comment) and `TM-004` (per-PR affected-issue cap) should be folded into slice implementation and verified in `itp-review` / `itp-verify`.
