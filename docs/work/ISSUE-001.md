# ISSUE-001: Project Bootstrap, Tooling, CI & Smoke Test

## Objective
Bootstrap the greenfield TypeScript/Node.js repository with minimal chosen tooling (`octokit`, `typescript`, `esbuild`, `@biomejs/biome`, built-in `node:test`), `action.yml` targeting `node24`, CI workflow, a minimal `src/action/index.ts` stub, bundled `dist/index.js`, and a passing smoke test.

## Linked Requirement IDs
- `REQ-01` (partial: `action.yml` runtime/entrypoint & input declarations)
- `REQ-09` (partial: build/test/lint/CI baseline)
- Decisions: `DEC-01`, `DEC-02`, `DEC-12`, `DEC-13`; `ADR-0001`

## Acceptance Criteria
- [ ] `package.json` includes `octokit` as sole runtime dependency and `typescript`, `esbuild`, `@biomejs/biome`, `@types/node` as dev dependencies; `package-lock.json` is generated and committed.
- [ ] `tsconfig.json` uses `strict: true` and targets `node24`-compatible JS (`ES2022` / `NodeNext` or `Bundler` module resolution with `noEmit: true`).
- [ ] `biome.json` configures linting and formatting cleanly with zero warnings/errors.
- [ ] `action.yml` declares inputs (`github-token`, `min-prs`, `max-rows`, `command`, `issue-number`) and `runs.using: 'node24'`, `runs.main: 'dist/index.js'`.
- [ ] `.github/workflows/ci.yml` runs `npm ci`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` on `push` and `pull_request` (minimal `contents: read` permission).
- [ ] `test/smoke/bootstrap.test.ts` executes `dist/index.js` under Node and asserts it exits cleanly on a harmless stub invocation (smoke test green).
- [ ] `.gitignore` ignores `node_modules/` while keeping `dist/` tracked (GitHub Actions runs `dist/index.js` directly from repo).

## Relevant Files / Modules
- `package.json`, `package-lock.json`, `tsconfig.json`, `biome.json`, `.gitignore`
- `action.yml`
- `.github/workflows/ci.yml`
- `src/action/index.ts` (minimal stub), `dist/index.js` (generated bundle)
- `test/smoke/bootstrap.test.ts`

## Dependencies
- None (first slice; greenfield bootstrap).

## Out-of-Scope Behavior
- Core triage logic, GitHub API queries, Markdown rendering, or README workflow guide (covered in `ISSUE-002`–`ISSUE-004`).

## Validation Strategy
- Run `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` locally after installing dependencies.

## Pass Bar & How Judged
- Command: `npm run typecheck && npm run lint && npm run build && npm test`
- Passing output: Exit code `0` for all four commands; `node:test` reports `>= 1` passing smoke test and `0` failures; `dist/index.js` exists and runs cleanly.

## Documentation Impact
- `none` (bootstrap infrastructure only; `README.md` updated in `ISSUE-004`).

## Conditional Specialist Triggers
- `none` (no production security logic, UI, DB, or AI workflow yet; CI workflow uses `contents: read` only).

## Merge Gate
- All checks green + `code-review` verdict approved in `itp-review`.
