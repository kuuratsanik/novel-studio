import * as vscode from "vscode";
import { readWorkspaceFile, writeWorkspaceFile } from "./workspaceIo";

export async function addComment(): Promise<string> {
  const ed = vscode.window.activeTextEditor;
  const sel = ed?.document.getText(ed.selection) || "";
  const note = await vscode.window.showInputBox({ prompt: "Comment" });
  if (!note) return "";
  const dest = `compile/comments.md`;
  let existing = "";
  try {
    existing = await readWorkspaceFile(dest);
  } catch {
    existing = "";
  }
  const block = `## ${new Date().toISOString()}\n\n> ${sel.slice(0, 200)}\n\n${note}\n`;
  const next = existing.trim()
    ? `${existing.replace(/\s*$/, "")}\n\n${block}`
    : `# Comments\n\n${block}`;
  await writeWorkspaceFile(dest, next.endsWith("\n") ? next : `${next}\n`);
  return dest;
}
