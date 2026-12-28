import * as vscode from "vscode";
import { listMarkdown } from "./workspaceIo";
import { draftSortKey } from "./frontmatter";
import { uriFor } from "./workspaceIo";
import { wordCount } from "./proseStats";

export interface ChapterEntry {
  rel: string;
  title: string;
  words: number;
  order: number;
}

export async function listChapters(): Promise<ChapterEntry[]> {
  return (await listMarkdown())
    .filter((f) => f.rel.startsWith("drafts/") && !f.rel.includes("/contracts/"))
    .map((f) => ({
      rel: f.rel,
      title: f.rel.replace(/^drafts\//, "").replace(/\.md$/, ""),
      words: wordCount(f.text),
      order: draftSortKey(f.rel, f.text),
    }))
    .sort((a, b) => a.order - b.order);
}

export async function openChapterRel(rel: string): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(uriFor(rel));
  await vscode.window.showTextDocument(doc);
}

export async function openChapterTimeline(): Promise<void> {
  const chapters = await listChapters();
  if (!chapters.length) {
    vscode.window.showInformationMessage("No draft chapters found.");
    return;
  }
  const pick = await vscode.window.showQuickPick(
    chapters.map((c) => ({
      label: c.title,
      description: `${c.words} words`,
      detail: c.rel,
    })),
    { title: "Chapter timeline", matchOnDescription: true },
  );
  if (!pick?.detail) return;
  await openChapterRel(pick.detail);
}

export class ChapterTimelineProvider implements vscode.TreeDataProvider<ChapterEntry> {
  private readonly _onDidChange = new vscode.EventEmitter<ChapterEntry | undefined>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  refresh(): void {
    this._onDidChange.fire(undefined);
  }

  getTreeItem(el: ChapterEntry): vscode.TreeItem {
    const item = new vscode.TreeItem(el.title, vscode.TreeItemCollapsibleState.None);
    item.description = `${el.words} words`;
    item.tooltip = el.rel;
    item.command = {
      command: "novelStudio.openTimelineChapter",
      title: "Open chapter",
      arguments: [el.rel],
    };
    try {
      item.resourceUri = uriFor(el.rel);
    } catch {
      // workspace may be closed
    }
    return item;
  }

  async getChildren(el?: ChapterEntry): Promise<ChapterEntry[]> {
    if (el) return [];
    try {
      return await listChapters();
    } catch {
      return [];
    }
  }
}
