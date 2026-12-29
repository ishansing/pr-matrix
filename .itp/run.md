run:
  goal: "Start with the pr-matrix project idea in README.md"
  scale: standard
  checkpoints: phase
  next_phase: complete
  completed: [research, align, spec, architecture, slice, implement, review, verify]
  artifacts:
    research: docs/product/research.md
    assumptions: docs/product/assumptions.md
    unknowns: docs/product/unknowns.md
    decisions: docs/product/decisions.md
    spec: docs/product/spec.md
    acceptance_criteria: docs/product/acceptance-criteria.md
    architecture: docs/architecture/architecture.md
    adrs:
      - docs/architecture/ADR/0001-typescript-node24-github-action.md
      - docs/architecture/ADR/0002-github-port-seam-and-api-strategy.md
      - docs/architecture/ADR/0003-deterministic-similarity-and-comment-lifecycle.md
    threat_model: docs/architecture/pr-matrix-threat-model.md
    slices:
      - docs/work/ISSUE-001.md
      - docs/work/ISSUE-002.md
      - docs/work/ISSUE-003.md
      - docs/work/ISSUE-004.md
    bundle: dist/index.js
    review: docs/work/review.md
    verification: docs/work/verification.md
  loaded_skills: [itp-research, research, itp-align, grilling, itp-spec, writing-for-agents, itp-architecture, codebase-design, security-threat-model, itp-slice, itp-implement, tdd, itp-review, code-review, differential-review, itp-verify, verification-before-completion]
  open_questions: [UNK-11, UNK-12]
  metrics:
    phases_completed: 8
    skills_loaded: 17
    artifacts_written: 18
    tests_passed: 38
    node_smoke_tests_passed: 3
  amendments:
    - phase: implement
      reason: "User requested Bun instead of Node for toolchain, bundler, and test runner (kept dist/index.js targeting node for GitHub Actions node24)"
