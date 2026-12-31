import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { parseActionInputs } from "../../src/app/events.ts";
import {
  handleWebhookEvent,
  parseWebhookTrigger,
  verifyWebhookSignature,
} from "../../src/app/webhook.ts";
import { FakeGitHubAdapter } from "./fake-github.ts";

const config = parseActionInputs({
  "INPUT_GITHUB-TOKEN": "ghs_app_installation",
  GITHUB_REPOSITORY: "acme/widgets",
});

test("parseWebhookTrigger handles check_suite completed with empty pull_requests (fork PR)", () => {
  const trigger = parseWebhookTrigger(
    "check_suite",
    {
      action: "completed",
      check_suite: { head_sha: "fork123", pull_requests: [] },
    },
    config,
  );
  assert.deepEqual(trigger, {
    kind: "workflow_run",
    headSha: "fork123",
    prNumbers: [],
  });

  // Ignore non-completed check_suite actions
  assert.equal(
    parseWebhookTrigger(
      "check_suite",
      { action: "requested", check_suite: { head_sha: "abc", pull_requests: [] } },
      config,
    ),
    null,
  );
});

test("handleWebhookEvent runs full matrix via check_suite head_sha fallback", async () => {
  const gh = new FakeGitHubAdapter();
  gh.commitPrs.set("fork123", [10]);
  gh.prClosing.set(10, { body: "Fixes #42", issueNumbers: [] });
  gh.issues.set(42, { issueCreatedAt: "2026-12-01T00:00:00Z", prNumbers: [10, 11] });
  for (const num of [10, 11]) {
    gh.prs.set(num, {
      number: num,
      title: `PR ${num}`,
      url: `https://github.com/acme/widgets/pull/${num}`,
      authorLogin: `user${num}`,
      isDraft: false,
      headSha: `sha${num}`,
      createdAt: "2026-12-01T01:00:00Z",
      checks: [{ kind: "check_run", status: "COMPLETED", conclusion: "SUCCESS" }],
    });
    gh.files.set(num, {
      files: [{ filename: "src/a.ts", additions: 1, deletions: 0, patch: "+x" }],
      truncated: false,
    });
  }

  const res = await handleWebhookEvent(
    "check_suite",
    { action: "completed", check_suite: { head_sha: "fork123", pull_requests: [] } },
    config,
    gh,
  );
  assert.ok(res);
  assert.equal(res.created, 1);
  assert.deepEqual(gh.calls.findOpenPrsByCommit, ["fork123"]);
});

test("verifyWebhookSignature validates HMAC-SHA256 headers in constant time", () => {
  const secret = "whsec_test_secret";
  const body = JSON.stringify({ action: "completed" });
  const goodSig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  assert.equal(verifyWebhookSignature(body, goodSig, secret), true);
  assert.equal(verifyWebhookSignature(`${body} `, goodSig, secret), false);
  assert.equal(verifyWebhookSignature(body, goodSig, "wrong_secret"), false);
  assert.equal(verifyWebhookSignature(body, undefined, secret), false);
  assert.equal(verifyWebhookSignature(body, "sha1=deadbeef", secret), false);
  assert.equal(verifyWebhookSignature(body, "sha256=nothex", secret), false);
  assert.equal(verifyWebhookSignature(body, goodSig, ""), false);
});
