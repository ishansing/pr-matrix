import type { DiffFile, NearestPeer } from "./types.ts";

const IGNORED_BASENAMES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "cargo.lock",
  "poetry.lock",
  "uv.lock",
  "go.sum",
  "gemfile.lock",
  "composer.lock",
]);

const IGNORED_SUFFIXES = [".min.js", ".min.css", ".map", ".snap"];
const MAX_TOKENIZED_LINES_PER_PR = 5000;

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function normalizePathAndBase(rawPath: string): { path: string; base: string } {
  const path = normalizePath(rawPath).toLowerCase();
  const base = path.slice(path.lastIndexOf("/") + 1);
  return { path, base };
}

export function isIgnoredFile(rawPath: string): boolean {
  const { path, base } = normalizePathAndBase(rawPath);
  if (IGNORED_BASENAMES.has(base)) return true;
  if (IGNORED_SUFFIXES.some((suffix) => path.endsWith(suffix))) return true;
  if (path.startsWith("dist/") || path.includes("/dist/")) return true;
  return false;
}

export function isTestFile(rawPath: string): boolean {
  const { path, base } = normalizePathAndBase(rawPath);
  if (
    path.includes("/__tests__/") ||
    path.startsWith("__tests__/") ||
    path.includes("/tests/") ||
    path.startsWith("tests/") ||
    path.includes("/test/") ||
    path.startsWith("test/")
  ) {
    return true;
  }
  return (
    /\.test\.[^./]+$/.test(base) ||
    /\.spec\.[^./]+$/.test(base) ||
    /_test\.go$/.test(base) ||
    /^test_.*\.py$/.test(base) ||
    /_test\.py$/.test(base) ||
    /test\.java$/.test(base) ||
    /_spec\.rb$/.test(base)
  );
}

interface PreparedPr {
  number: number;
  lineTokens: Set<string>;
  filePaths: Set<string>;
  usePathFallback: boolean;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  let intersection = 0;
  for (const item of smaller) {
    if (larger.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function preparePr(pr: { number: number; files: DiffFile[] }): PreparedPr {
  const lineTokens = new Set<string>();
  const filePaths = new Set<string>();
  let usePathFallback = false;
  let seenLines = 0;

  for (const file of pr.files) {
    if (isIgnoredFile(file.filename)) continue;
    const normPath = normalizePath(file.filename);
    filePaths.add(normPath);

    if (usePathFallback && seenLines >= MAX_TOKENIZED_LINES_PER_PR) {
      continue;
    }

    if (typeof file.patch !== "string") {
      usePathFallback = true;
      continue;
    }

    const lines = file.patch.split(/\r?\n/);
    for (const line of lines) {
      if (seenLines >= MAX_TOKENIZED_LINES_PER_PR) {
        usePathFallback = true;
        break;
      }
      if (
        (line.startsWith("+") || line.startsWith("-")) &&
        !line.startsWith("+++") &&
        !line.startsWith("---")
      ) {
        const normalized = line.slice(1).trim().replace(/\s+/g, " ");
        if (normalized.length > 0) {
          lineTokens.add(`${normPath}\0${normalized}`);
          seenLines++;
        }
      }
    }
  }

  return { number: pr.number, lineTokens, filePaths, usePathFallback };
}

export function computePairwiseSimilarity(
  prs: Array<{ number: number; files: DiffFile[] }>,
): Map<number, NearestPeer | null> {
  const prepared = prs.map(preparePr);
  const result = new Map<number, NearestPeer | null>();

  for (let i = 0; i < prepared.length; i++) {
    const current = prepared[i];
    if (!current) continue;
    let best: NearestPeer | null = null;

    for (let j = 0; j < prepared.length; j++) {
      if (i === j) continue;
      const other = prepared[j];
      if (!other) continue;
      const partial = current.usePathFallback || other.usePathFallback;
      const similarity = partial
        ? jaccard(current.filePaths, other.filePaths)
        : jaccard(current.lineTokens, other.lineTokens);

      if (
        best === null ||
        similarity > best.similarity ||
        (similarity === best.similarity && other.number < best.prNumber)
      ) {
        best = { prNumber: other.number, similarity, partial };
      }
    }

    result.set(current.number, best);
  }

  return result;
}
