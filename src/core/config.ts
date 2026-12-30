import type { RepoConfig } from "./types.ts";

const MAX_CONFIG_BYTES = 16_384;
const MAX_PATTERNS = 50;
const MAX_PATTERN_LENGTH = 128;

// Exact O(n*m) DP wildcard matcher supporting `*` (non-`/`), `**` (any chars), and `**/` (directory boundary).
export function matchesGlob(rawPath: string, rawPattern: string): boolean {
  const path = rawPath.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  const pattern = rawPattern.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();

  type Token =
    { kind: "lit"; ch: string } | { kind: "star" } | { kind: "globstar" } | { kind: "globstarDir" };
  const tokens: Token[] = [];
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === "*" && pattern[i + 1] === "*") {
      while (pattern[i + 1] === "*") i++;
      if (pattern[i + 1] === "/") {
        i++;
        tokens.push({ kind: "globstarDir" });
      } else {
        tokens.push({ kind: "globstar" });
      }
    } else if (pattern[i] === "*") {
      tokens.push({ kind: "star" });
    } else {
      tokens.push({ kind: "lit", ch: pattern[i] ?? "" });
    }
  }

  const m = tokens.length;
  let prev = new Array<boolean>(m + 1).fill(false);
  // Tracks whether tokens[0..j-2] matched some prefix ending before the current index (for `**/`).
  const dirOpen = new Array<boolean>(m + 1).fill(false);
  prev[0] = true;
  for (let j = 1; j <= m; j++) {
    const tok = tokens[j - 1];
    if (tok && (tok.kind === "star" || tok.kind === "globstar" || tok.kind === "globstarDir")) {
      prev[j] = prev[j - 1] ?? false;
      if (tok.kind === "globstarDir" && prev[j - 1]) {
        dirOpen[j] = true;
      }
    }
  }

  for (let i = 0; i < path.length; i++) {
    const ch = path[i];
    const curr = new Array<boolean>(m + 1).fill(false);
    for (let j = 1; j <= m; j++) {
      const tok = tokens[j - 1];
      if (!tok) continue;
      if (tok.kind === "globstar") {
        curr[j] = (curr[j - 1] ?? false) || (prev[j] ?? false);
      } else if (tok.kind === "globstarDir") {
        // Only open/skip a `**/` directory boundary right after consuming `/`.
        if (ch === "/" && curr[j - 1]) {
          dirOpen[j] = true;
        }
        curr[j] = ch === "/" && (dirOpen[j] ?? false);
      } else if (tok.kind === "star") {
        curr[j] = (curr[j - 1] ?? false) || (ch !== "/" && (prev[j] ?? false));
      } else if (tok.ch === ch) {
        curr[j] = prev[j - 1] ?? false;
      }
    }
    prev = curr;
  }

  return prev[m] ?? false;
}

function parsePatternList(value: unknown, field: string): { list: string[]; error?: string } {
  if (value === undefined) return { list: [] };
  if (!Array.isArray(value)) {
    return { list: [], error: `${field} must be an array of strings` };
  }
  if (value.length > MAX_PATTERNS) {
    return { list: [], error: `${field} exceeds max ${MAX_PATTERNS} patterns` };
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.trim().length === 0) {
      return { list: [], error: `${field} entries must be non-empty strings` };
    }
    if (item.length > MAX_PATTERN_LENGTH) {
      return { list: [], error: `${field} entries must be <= ${MAX_PATTERN_LENGTH} chars` };
    }
    out.push(item.trim());
  }
  return { list: out };
}

function parseOptionalPositiveInt(
  value: unknown,
  field: string,
): { value?: number; error?: string } {
  if (value === undefined) return {};
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    return { error: `${field} must be a positive integer` };
  }
  return { value };
}

const utf8Encoder = new TextEncoder();

export function parseRepoConfig(raw: string): { config: RepoConfig | null; warning?: string } {
  if (utf8Encoder.encode(raw).byteLength > MAX_CONFIG_BYTES) {
    return {
      config: null,
      warning: `Ignoring .github/pr-matrix.json: exceeds ${MAX_CONFIG_BYTES} bytes`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { config: null, warning: "Ignoring .github/pr-matrix.json: invalid JSON" };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { config: null, warning: "Ignoring .github/pr-matrix.json: expected a JSON object" };
  }

  const obj = parsed as Record<string, unknown>;
  const ignoreRes = parsePatternList(obj.ignorePaths, "ignorePaths");
  if (ignoreRes.error) {
    return { config: null, warning: `Ignoring .github/pr-matrix.json: ${ignoreRes.error}` };
  }
  const testRes = parsePatternList(obj.testPaths, "testPaths");
  if (testRes.error) {
    return { config: null, warning: `Ignoring .github/pr-matrix.json: ${testRes.error}` };
  }
  const minPrsRes = parseOptionalPositiveInt(obj.minPrs, "minPrs");
  if (minPrsRes.error) {
    return { config: null, warning: `Ignoring .github/pr-matrix.json: ${minPrsRes.error}` };
  }
  const maxRowsRes = parseOptionalPositiveInt(obj.maxRows, "maxRows");
  if (maxRowsRes.error) {
    return { config: null, warning: `Ignoring .github/pr-matrix.json: ${maxRowsRes.error}` };
  }

  const config: RepoConfig = {
    ignorePaths: ignoreRes.list,
    testPaths: testRes.list,
  };
  if (minPrsRes.value !== undefined) config.minPrs = minPrsRes.value;
  if (maxRowsRes.value !== undefined) config.maxRows = maxRowsRes.value;
  return { config };
}
