# ADR-0001: TypeScript, Node 24 GitHub Action, and Minimal Tooling

- Status: Accepted
- Date: 2026-12-29
- Traceability: `DEC-01`, `DEC-02`, `DEC-12`, `DEC-13`, `REQ-01`

## Context

`pr-matrix` is a greenfield deterministic triage tool that needs zero-hosting adoption on GitHub repositories and official REST/GraphQL API coverage. Local development uses Bun (`bun install`, `bun build --target=node`, `bun test`); GitHub Actions JS actions run on `node24` (Node 20 retired).

## Decision

1. Implement the core logic as a pure, transport-agnostic TypeScript library and ship a bundled **GitHub Action** (`dist/index.js`, `action.yml` with `runs.using: 'node24'`).
2. Use **`octokit`** as the sole runtime dependency; read Action inputs/events directly from `process.env` and `GITHUB_EVENT_PATH` rather than adding `@actions/core` / `@actions/github`.
3. Use minimal dev tooling (amended to **Bun** per user feedback): **Bun** (`bun install` / `bun.lock`, `bun build src/action/index.ts --target=node --outfile=dist/index.js`, `bun test`), `typescript` (strict, `target: ES2022`), and `@biomejs/biome` (lint + format). No `esbuild` devDependency needed.

## Alternatives Considered

- **Go (`google/go-github`) or Python (`PyGithub`):** Third-party, REST-centric SDKs; require extra GraphQL clients and binary/env setup in Actions.
- **Hosted GitHub App (Probot / Workers):** Adds hosting, webhook secret, and private-key operational burden before MVP proves value.
- **Bun runtime:** Actions JS runtime is `node24`, adding compatibility overhead for zero MVP benefit.
- **`@actions/core` + `@actions/github`:** Unnecessary transitive dependencies for reading 5 inputs and emitting log annotations.

## Consequences

- Zero-infrastructure adoption via a single workflow file.
- Small bundle and fast cold start in GitHub Actions.
- Core modules stay decoupled from Actions so a GitHub App adapter can be added later.
- Local Node `v26.13.1` is newer than Actions `node24`, so CI / `bun build --target=node` must guard against Node 26-only APIs (`UNK-12`).
