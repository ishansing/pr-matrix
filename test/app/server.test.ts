import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createWebhookServer, loadServerEnv } from "../../src/app/server.ts";
import { FakeGitHubAdapter } from "./fake-github.ts";

const SECRET = "whsec_server_test";

function sign(body: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

async function withServer(
  handler: (baseUrl: string, gh: FakeGitHubAdapter) => Promise<void>,
  maxBodyBytes?: number,
): Promise<void> {
  const gh = new FakeGitHubAdapter();
  gh.commitPrs.set("forksha", [10]);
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

  const server = createWebhookServer({
    webhookSecret: SECRET,
    maxBodyBytes,
    getGithubPort: async () => gh,
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await handler(`http://127.0.0.1:${port}`, gh);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

test("loadServerEnv validates required vars and normalizes escaped newlines", () => {
  const cfg = loadServerEnv({
    GITHUB_APP_ID: "12345",
    GITHUB_PRIVATE_KEY: "line1\\nline2",
    GITHUB_WEBHOOK_SECRET: "secret",
    PORT: "8080",
  });
  assert.equal(cfg.appId, "12345");
  assert.equal(cfg.privateKey, "line1\nline2");
  assert.equal(cfg.webhookSecret, "secret");
  assert.equal(cfg.port, 8080);

  assert.throws(() => loadServerEnv({}));
});

test("webhook server handles healthz, auth, validation, ignored events, and check_suite triage", async () => {
  await withServer(async (baseUrl, gh) => {
    const health = await fetch(`${baseUrl}/healthz`);
    assert.equal(health.status, 200);

    const badSig = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: { "x-github-event": "ping", "x-hub-signature-256": "sha256=bad" },
      body: "{}",
    });
    assert.equal(badSig.status, 401);

    const badJsonBody = "{oops";
    const badJson = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: {
        "x-github-event": "check_suite",
        "x-hub-signature-256": sign(badJsonBody),
      },
      body: badJsonBody,
    });
    assert.equal(badJson.status, 400);

    const ignoredBody = JSON.stringify({
      action: "requested",
      installation: { id: 7 },
      repository: { name: "widgets", owner: { login: "acme" } },
      check_suite: { head_sha: "forksha", pull_requests: [] },
    });
    const ignored = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: {
        "x-github-event": "check_suite",
        "x-hub-signature-256": sign(ignoredBody),
      },
      body: ignoredBody,
    });
    assert.equal(ignored.status, 202);

    const validBody = JSON.stringify({
      action: "completed",
      installation: { id: 7 },
      repository: { name: "widgets", owner: { login: "acme" } },
      check_suite: { head_sha: "forksha", pull_requests: [] },
    });
    const ok = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: {
        "x-github-event": "check_suite",
        "x-hub-signature-256": sign(validBody),
      },
      body: validBody,
    });
    assert.equal(ok.status, 200);
    const json = (await ok.json()) as { created: number };
    assert.equal(json.created, 1);
    assert.equal(gh.calls.created.length, 1);
  });
});

test("webhook server rejects oversized payloads with 413", async () => {
  await withServer(async (baseUrl) => {
    const big = "x".repeat(64);
    const res = await fetch(`${baseUrl}/webhook`, {
      method: "POST",
      headers: { "x-github-event": "ping", "x-hub-signature-256": sign(big) },
      body: big,
    });
    assert.equal(res.status, 413);
  }, 32);
});
