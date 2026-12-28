import * as vscode from "vscode";
import { inflateRawSync } from "zlib";
import { writeWorkspaceFile } from "./workspaceIo";
import { seedContract } from "./contracts";
import { chapterDraftMarkdown, chapterFileName, splitDocxByHeadings } from "./docxHeadings";

export async function importDocx(): Promise<string> {
  const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { Word: ["docx"] } });
  if (!picked?.[0]) return "";
  const bytes = Buffer.from(await vscode.workspace.fs.readFile(picked[0]));
  const xml = extractDocumentXml(bytes);
  const chapters = splitDocxByHeadings(xml);
  if (!chapters.length) throw new Error("No readable paragraphs in document.xml.");

  const written: string[] = [];
  for (let i = 0; i < chapters.length; i++) {
    const rel = `drafts/${chapterFileName(i + 1)}`;
    await writeWorkspaceFile(rel, chapterDraftMarkdown(i + 1, chapters[i].title, chapters[i].body));
    await seedContract(rel);
    written.push(rel);
  }
  return `Imported ${written.length} chapter(s): ${written.join(", ")}`;
}

function extractDocumentXml(buf: Buffer): string {
  const name = "word/document.xml";
  let offset = 0;
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const comp = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extra = buf.readUInt16LE(offset + 28);
    const n = buf.slice(offset + 30, offset + 30 + nameLen).toString("utf8");
    const start = offset + 30 + nameLen + extra;
    const raw = buf.slice(start, start + comp);
    if (n === name) {
      if (method === 0) return raw.toString("utf8");
      return inflateRawSync(raw).toString("utf8");
    }
    offset = start + comp;
  }
  throw new Error("Not a valid .docx");
}
