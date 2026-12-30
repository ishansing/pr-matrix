import assert from "node:assert/strict";
import test from "node:test";
import { matchesGlob, parseRepoConfig } from "../../src/core/config.ts";
import { isIgnoredFile, isTestFile } from "../../src/core/diff.ts";

test("matchesGlob handles *, **, and regex metacharacters safely", () => {
  assert.equal(matchesGlob("pkg/api.pb.go", "*.pb.go"), false);
  assert.equal(matchesGlob("pkg/api.pb.go", "**/*.pb.go"), true);
  assert.equal(matchesGlob("api.pb.go", "*.pb.go"), true);
  assert.equal(matchesGlob("src/generated/types.ts", "src/generated/**"), true);
  assert.equal(matchesGlob("src/file(1)+v2.ts", "src/file(1)+v2.ts"), true);
  assert.equal(matchesGlob("src/other.ts", "src/generated/**"), false);
  // Directory boundary for `**/` must not match partial prefix/suffix names
  assert.equal(matchesGlob("pkg/api.pb.go", "pkg/**/*.pb.go"), true);
  assert.equal(matchesGlob("pkg/a/b/api.pb.go", "pkg/**/*.pb.go"), true);
  assert.equal(matchesGlob("pkgx/api.pb.go", "pkg/**/*.pb.go"), false);
  assert.equal(matchesGlob("barfoo.ts", "**/foo.ts"), false);
  assert.equal(matchesGlob("a/barfoo.ts", "**/foo.ts"), false);
  assert.equal(matchesGlob("foo.ts", "**/foo.ts"), true);
  assert.equal(matchesGlob("ac.ts", "a**/c.ts"), false);
  assert.equal(matchesGlob("ab/c.ts", "a**/c.ts"), false);
  assert.equal(matchesGlob("a/b/c.ts", "a/**/c.ts"), true);
  // Pathological pattern must terminate cleanly with zero ReDoS
  assert.equal(matchesGlob("a".repeat(200), "**/**/**/**/**b"), false);
});

test("parseRepoConfig validates schema, bounds, and rejects invalid payloads", () => {
  const ok = parseRepoConfig(
    JSON.stringify({
      ignorePaths: ["**/*.pb.go", "gen/**"],
      testPaths: ["**/e2e/**"],
      minPrs: 3,
      maxRows: 15,
    }),
  );
  assert.equal(ok.warning, undefined);
  assert.deepEqual(ok.config, {
    ignorePaths: ["**/*.pb.go", "gen/**"],
    testPaths: ["**/e2e/**"],
    minPrs: 3,
    maxRows: 15,
  });

  // Invalid JSON
  const badJson = parseRepoConfig("{not json");
  assert.equal(badJson.config, null);
  assert.ok(badJson.warning);

  // Invalid minPrs / maxRows / non-string entries
  const badFields = parseRepoConfig(JSON.stringify({ minPrs: 0, ignorePaths: [123] }));
  assert.equal(badFields.config, null);
  assert.ok(badFields.warning);

  // Oversized multi-byte UTF-8 payload exceeding 16,384 bytes
  const multiByte = JSON.stringify({ ignorePaths: ["€".repeat(6000)] });
  assert.ok(multiByte.length < 16_384);
  const tooBigBytes = parseRepoConfig(multiByte);
  assert.equal(tooBigBytes.config, null);
  assert.ok(tooBigBytes.warning);

  // Oversized pattern list
  const tooMany = parseRepoConfig(
    JSON.stringify({ ignorePaths: Array.from({ length: 51 }, (_, i) => `p${i}`) }),
  );
  assert.equal(tooMany.config, null);
  assert.ok(tooMany.warning);
});

test("extra ignorePaths and testPaths extend built-in defaults", () => {
  assert.equal(isIgnoredFile("pkg/model.pb.go"), false);
  assert.equal(isIgnoredFile("pkg/model.pb.go", ["**/*.pb.go"]), true);
  assert.equal(isIgnoredFile("package-lock.json", ["**/*.pb.go"]), true);

  assert.equal(isTestFile("e2e/login.flow.ts"), false);
  assert.equal(isTestFile("e2e/login.flow.ts", ["e2e/**"]), true);
  assert.equal(isTestFile("src/app.test.ts", ["e2e/**"]), true);
});
