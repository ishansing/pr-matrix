import type { RepoRef } from "./types.ts";

const CLOSING_KEYWORD_RE =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?::\s*|\s+)(?:([a-z0-9._-]+\/[a-z0-9._-]+))?#([1-9][0-9]*)\b/gi;

function stripHtmlComments(text: string): string {
  let out = "";
  let pos = 0;
  while (pos < text.length) {
    const start = text.indexOf("<!--", pos);
    if (start === -1) {
      out += text.slice(pos);
      break;
    }
    out += text.slice(pos, start);
    const end = text.indexOf("-->", start + 4);
    if (end === -1) {
      break;
    }
    out += " ";
    pos = end + 3;
  }
  return out;
}

function stripCodeBlocksAndSpans(text: string): string {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let fenceChar: string | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (fenceChar === null) {
      if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
        const ch = trimmed[0];
        let count = 0;
        while (trimmed[count] === ch) count++;
        fenceChar = ch ?? null;
        fenceLen = count;
        continue;
      }
      // Remove inline backtick spans linearly
      let cleaned = "";
      let i = 0;
      while (i < line.length) {
        if (line[i] === "`") {
          const close = line.indexOf("`", i + 1);
          if (close !== -1) {
            cleaned += " ";
            i = close + 1;
            continue;
          }
        }
        cleaned += line[i];
        i++;
      }
      kept.push(cleaned);
    } else if (trimmed.startsWith(fenceChar.repeat(fenceLen))) {
      fenceChar = null;
      fenceLen = 0;
    }
  }

  return kept.join("\n");
}

export function extractClosingIssueNumbers(body: string, repo: RepoRef): number[] {
  if (!body) return [];
  const sanitized = stripCodeBlocksAndSpans(stripHtmlComments(body));
  const currentRepo = `${repo.owner}/${repo.repo}`.toLowerCase();
  const found = new Set<number>();

  CLOSING_KEYWORD_RE.lastIndex = 0;
  for (const match of sanitized.matchAll(CLOSING_KEYWORD_RE)) {
    const refRepo = match[1]?.toLowerCase();
    if (refRepo && refRepo !== currentRepo) continue;
    const num = Number.parseInt(match[2] ?? "", 10);
    if (Number.isSafeInteger(num) && num > 0) {
      found.add(num);
    }
  }

  return [...found].sort((a, b) => a - b);
}
