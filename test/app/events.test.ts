import assert from "node:assert/strict";
import test from "node:test";
import { authorizeAndParseEvent, parseActionInputs } from "../../src/app/events.ts";

const baseEnv = {
  "INPUT_GITHUB-TOKEN": "ghs_test",
  GITHUB_REPOSITORY: "acme/widgets",
};

test("parseActionInputs parses valid inputs and defaults", () => {
  const cfg = parseActionInputs(baseEnv);
  assert.equal(cfg.repo.owner, "acme");
  assert.equal(cfg.repo.repo, "widgets");
  assert.equal(cfg.minPrs, 2);
  assert.equal(cfg.maxRows, 30);
  assert.equal(cfg.command, "/pr-matrix");
  assert.equal(cfg.issueNumberOverride, null);
});

test("parseActionInputs rejects invalid numeric inputs before API calls", () => {
  for (const bad of ["0", "-1", "abc", "1.5"]) {
    assert.throws(() => parseActionInputs({ ...baseEnv, "INPUT_MIN-PRS": bad }));
    assert.throws(() => parseActionInputs({ ...baseEnv, "INPUT_MAX-ROWS": bad }));
  }
  assert.throws(() => parseActionInputs({ ...baseEnv, "INPUT_ISSUE-NUMBER": "#12" }));
  assert.throws(() => parseActionInputs({ ...baseEnv, "INPUT_ISSUE-NUMBER": "0" }));
  assert.throws(() => parseActionInputs({ GITHUB_REPOSITORY: "acme/widgets" }));
  assert.throws(() =>
    parseActionInputs({ "INPUT_GITHUB-TOKEN": "tok", GITHUB_REPOSITORY: "invalid" }),
  );
});

test("issue_comment allows only authorized standalone command on issues (not PRs)", () => {
  const cfg = parseActionInputs(baseEnv);

  const allowed = authorizeAndParseEvent(
    "issue_comment",
    {
      action: "created",
      issue: { number: 42 },
      comment: { body: "  /pr-matrix  ", author_association: "COLLABORATOR" },
    },
    cfg,
  );
  assert.deepEqual(allowed, { kind: "issue", issueNumber: 42 });

  // Unauthorized author association
  assert.equal(
    authorizeAndParseEvent(
      "issue_comment",
      {
        action: "created",
        issue: { number: 42 },
        comment: { body: "/pr-matrix", author_association: "CONTRIBUTOR" },
      },
      cfg,
    ),
    null,
  );

  // Comment on PR instead of issue
  assert.equal(
    authorizeAndParseEvent(
      "issue_comment",
      {
        action: "created",
        issue: { number: 42, pull_request: {} },
        comment: { body: "/pr-matrix", author_association: "OWNER" },
      },
      cfg,
    ),
    null,
  );

  // Non-matching comment body
  assert.equal(
    authorizeAndParseEvent(
      "issue_comment",
      {
        action: "created",
        issue: { number: 42 },
        comment: { body: "please run /pr-matrix later", author_association: "OWNER" },
      },
      cfg,
    ),
    null,
  );
});

test("pull_request_target edited captures previous body text", () => {
  const cfg = parseActionInputs(baseEnv);
  const parsed = authorizeAndParseEvent(
    "pull_request_target",
    {
      action: "edited",
      pull_request: { number: 7, body: "Updated body" },
      changes: { body: { from: "Fixes #12" } },
    },
    cfg,
  );
  assert.deepEqual(parsed, {
    kind: "pull_request",
    prNumber: 7,
    body: "Updated body",
    previousBody: "Fixes #12",
  });
});

test("workflow_run completed extracts pull_requests and head_sha", () => {
  const cfg = parseActionInputs(baseEnv);
  const parsed = authorizeAndParseEvent(
    "workflow_run",
    {
      action: "completed",
      workflow_run: { head_sha: "abc123", pull_requests: [] },
    },
    cfg,
  );
  assert.deepEqual(parsed, {
    kind: "workflow_run",
    headSha: "abc123",
    prNumbers: [],
  });
});

test("issue-number override only applies on workflow_dispatch", () => {
  const cfg = parseActionInputs({ ...baseEnv, "INPUT_ISSUE-NUMBER": "42" });
  assert.deepEqual(authorizeAndParseEvent("workflow_dispatch", {}, cfg), {
    kind: "issue",
    issueNumber: 42,
  });
  assert.equal(
    authorizeAndParseEvent(
      "issue_comment",
      {
        action: "created",
        issue: { number: 42 },
        comment: { body: "hi", author_association: "NONE" },
      },
      cfg,
    ),
    null,
  );
});
