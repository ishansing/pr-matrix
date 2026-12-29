import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("dist/index.js rejects invalid min-prs before making API calls", () => {
  const res = spawnSync(process.execPath, ["dist/index.js"], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      "INPUT_GITHUB-TOKEN": "ghs_dummy",
      GITHUB_REPOSITORY: "acme/widgets",
      "INPUT_MIN-PRS": "0",
    },
  });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /::error::Invalid min-prs/);
});

test("dist/index.js escapes workflow command characters in error annotations", () => {
  const res = spawnSync(process.execPath, ["dist/index.js"], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      "INPUT_GITHUB-TOKEN": "ghs_dummy",
      GITHUB_REPOSITORY: "acme/widgets",
      "INPUT_MIN-PRS": "bad\n::add-mask::secret\r100%",
    },
  });
  assert.equal(res.status, 1);
  assert.doesNotMatch(res.stderr, /\n::add-mask::/);
  assert.match(res.stderr, /%0A::add-mask::secret%0D100%25/);
});

test("dist/index.js exits cleanly as no-op for unauthorized issue_comment", () => {
  const dir = mkdtempSync(join(tmpdir(), "pr-matrix-smoke-"));
  try {
    const eventPath = join(dir, "event.json");
    writeFileSync(
      eventPath,
      JSON.stringify({
        action: "created",
        issue: { number: 42 },
        comment: { body: "/pr-matrix", author_association: "FIRST_TIME_CONTRIBUTOR" },
      }),
    );

    const res = spawnSync(process.execPath, ["dist/index.js"], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        "INPUT_GITHUB-TOKEN": "ghs_dummy",
        GITHUB_REPOSITORY: "acme/widgets",
        GITHUB_EVENT_NAME: "issue_comment",
        GITHUB_EVENT_PATH: eventPath,
      },
    });
    assert.equal(res.status, 0);
    assert.match(res.stdout, /no matching trigger/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
