/** Pure LoRA pair builder (no vscode). */

export interface LoraChapterSource {
  rel: string;
  text: string;
  goal?: string;
}

export interface LoraPair {
  instruction: string;
  input: string;
  output: string;
}

const DEFAULT_INSTRUCTION = "Continue this novel scene in the same voice.";
const TAIL_CHARS = 1500;

export function stripDraftBody(text: string): string {
  return text.replace(/^---[\s\S]*?---\n/, "").trim();
}

export function chapterTail(text: string, max = TAIL_CHARS): string {
  const body = stripDraftBody(text);
  return body.length <= max ? body : body.slice(-max);
}

function isGoldSkip(rel: string): boolean {
  const base = rel.replace(/^.*\//, "").toLowerCase();
  return base === "readme.md";
}

function sortByRel(a: LoraChapterSource, b: LoraChapterSource): number {
  return a.rel.localeCompare(b.rel, undefined, { numeric: true });
}

function pairsFromSequence(items: LoraChapterSource[]): LoraPair[] {
  const sorted = [...items].sort(sortByRel);
  const rows: LoraPair[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const output = stripDraftBody(cur.text);
    if (!output) continue;
    const prev = i > 0 ? sorted[i - 1] : undefined;
    rows.push({
      instruction: (cur.goal || "").trim() || DEFAULT_INSTRUCTION,
      input: prev ? chapterTail(prev.text) : "",
      output,
    });
  }
  return rows;
}

/** One JSONL-ready pair per chapter; gold/ pairs appended when present. */
export function buildLoraPairs(
  chapters: LoraChapterSource[],
  gold: LoraChapterSource[] = [],
): LoraPair[] {
  const drafts = chapters.filter((c) => !c.rel.includes("/contracts/"));
  const goldScenes = gold.filter((g) => g.rel.startsWith("gold/") && !isGoldSkip(g.rel));
  return [...pairsFromSequence(drafts), ...pairsFromSequence(goldScenes)];
}
