import { listMarkdown, writeWorkspaceFile } from "./workspaceIo";
import { loadContract } from "./contracts";
import { buildLoraPairs, LoraChapterSource } from "./loraPairs";

export async function exportLoraJsonl(): Promise<string> {
  const files = await listMarkdown();
  const drafts = files.filter((f) => f.rel.startsWith("drafts/") && !f.rel.includes("/contracts/"));
  const gold = files.filter((f) => f.rel.startsWith("gold/"));

  const chapters: LoraChapterSource[] = [];
  for (const d of drafts) {
    const loaded = await loadContract(d.rel);
    chapters.push({ rel: d.rel, text: d.text, goal: loaded?.contract.goal });
  }
  const goldRows: LoraChapterSource[] = gold.map((g) => ({ rel: g.rel, text: g.text }));
  const pairs = buildLoraPairs(chapters, goldRows);
  const lines = pairs.map((p) => JSON.stringify(p));
  return writeWorkspaceFile("compile/lora.jsonl", lines.join("\n") + (lines.length ? "\n" : ""));
}
