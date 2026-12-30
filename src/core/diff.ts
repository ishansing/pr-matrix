import { matchesGlob } from "./config.ts";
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

export function isIgnoredFile(rawPath: string, extraPatterns: string[] = []): boolean {
  const { path, base } = normalizePathAndBase(rawPath);
  if (IGNORED_BASENAMES.has(base)) return true;
  if (IGNORED_SUFFIXES.some((suffix) => path.endsWith(suffix))) return true;
  if (path.startsWith("dist/") || path.includes("/dist/")) return true;
  return extraPatterns.some((pattern) => matchesGlob(path, pattern));
}

export function isTestFile(rawPath: string, extraPatterns: string[] = []): boolean {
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
  if (
    /\.test\.[^./]+$/.test(base) ||
    /\.spec\.[^./]+$/.test(base) ||
    /_test\.go$/.test(base) ||
    /^test_.*\.py$/.test(base) ||
    /_test\.py$/.test(base) ||
    /test\.java$/.test(base) ||
    /_spec\.rb$/.test(base)
  ) {
    return true;
  }
  return extraPatterns.some((pattern) => matchesGlob(path, pattern));
}

interface PreparedPr {
  number: number;
  lineTokens: Set<string>;
  filePaths: Set<string>;
  usePathFallback: boolean;
}

const DUPLICATE_CLUSTER_THRESHOLD = 0.8;

function setIntersectionSize(a: Set<string>, b: Set<string>): number {
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  let intersection = 0;
  for (const item of smaller) {
    if (larger.has(item)) intersection++;
  }
  return intersection;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  const intersection = setIntersectionSize(a, b);
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function containmentScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0) return 0;
  return setIntersectionSize(a, b) / a.size;
}

function preparePr(
  pr: { number: number; files: DiffFile[] },
  extraIgnorePaths: string[] = [],
): PreparedPr {
  const lineTokens = new Set<string>();
  const filePaths = new Set<string>();
  let usePathFallback = false;
  let seenLines = 0;

  for (const file of pr.files) {
    if (isIgnoredFile(file.filename, extraIgnorePaths)) continue;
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

export function analyzeCompetingPrs(
  prs: Array<{ number: number; files: DiffFile[] }>,
  extraIgnorePaths: string[] = [],
  threshold = DUPLICATE_CLUSTER_THRESHOLD,
): {
  similarity: Map<number, NearestPeer | null>;
  clusters: Map<number, string | null>;
} {
  const prepared = prs.map((pr) => preparePr(pr, extraIgnorePaths));
  return {
    similarity: computeSimilarityFromPrepared(prepared),
    clusters: assignClustersFromPrepared(prepared, threshold),
  };
}

function computeSimilarityFromPrepared(prepared: PreparedPr[]): Map<number, NearestPeer | null> {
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
      const aSet = partial ? current.filePaths : current.lineTokens;
      const bSet = partial ? other.filePaths : other.lineTokens;
      const similarity = jaccard(aSet, bSet);
      const containment = containmentScore(aSet, bSet);

      if (
        best === null ||
        similarity > best.similarity ||
        (similarity === best.similarity && other.number < best.prNumber)
      ) {
        best = { prNumber: other.number, similarity, containment, partial };
      }
    }

    result.set(current.number, best);
  }

  return result;
}

function assignClustersFromPrepared(
  prepared: PreparedPr[],
  threshold: number,
): Map<number, string | null> {
  const adj = new Map<number, number[]>();
  for (const pr of prepared) {
    adj.set(pr.number, []);
  }

  for (let i = 0; i < prepared.length; i++) {
    const a = prepared[i];
    if (!a || a.usePathFallback) continue;
    for (let j = i + 1; j < prepared.length; j++) {
      const b = prepared[j];
      if (!b || b.usePathFallback) continue;
      if (jaccard(a.lineTokens, b.lineTokens) >= threshold) {
        adj.get(a.number)?.push(b.number);
        adj.get(b.number)?.push(a.number);
      }
    }
  }

  const visited = new Set<number>();
  const components: number[][] = [];
  for (const pr of prepared) {
    if (visited.has(pr.number)) continue;
    const queue = [pr.number];
    const component: number[] = [];
    visited.add(pr.number);
    while (queue.length > 0) {
      const curr = queue.shift();
      if (curr === undefined) continue;
      component.push(curr);
      for (const next of adj.get(curr) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (component.length >= 2) {
      component.sort((x, y) => x - y);
      components.push(component);
    }
  }

  components.sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0));
  const result = new Map<number, string | null>();
  for (const pr of prepared) {
    result.set(pr.number, null);
  }
  components.forEach((component, idx) => {
    const label = `C${idx + 1}`;
    for (const num of component) {
      result.set(num, label);
    }
  });
  return result;
}

export function computePairwiseSimilarity(
  prs: Array<{ number: number; files: DiffFile[] }>,
  extraIgnorePaths: string[] = [],
): Map<number, NearestPeer | null> {
  return computeSimilarityFromPrepared(prs.map((pr) => preparePr(pr, extraIgnorePaths)));
}

export function assignDuplicateClusters(
  prs: Array<{ number: number; files: DiffFile[] }>,
  threshold = DUPLICATE_CLUSTER_THRESHOLD,
  extraIgnorePaths: string[] = [],
): Map<number, string | null> {
  return assignClustersFromPrepared(
    prs.map((pr) => preparePr(pr, extraIgnorePaths)),
    threshold,
  );
}
