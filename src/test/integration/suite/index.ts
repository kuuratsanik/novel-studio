import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { findBrokenWikiLinksInFiles, wikiDefinitionsFromFiles } from "../../../services/wikiUtil";
import { auditContract } from "../../../services/contractAudit";
import { parseFrontmatter } from "../../../services/frontmatter";

function walkMarkdown(dir: string, prefix = ""): { rel: string; text: string }[] {
  const files: { rel: string; text: string }[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...walkMarkdown(abs, rel));
    else if (e.name.endsWith(".md")) files.push({ rel, text: fs.readFileSync(abs, "utf8") });
    else if (e.name.endsWith(".json") && prefix.includes("contracts")) {
      files.push({ rel, text: fs.readFileSync(abs, "utf8") });
    }
  }
  return files;
}

function auditDemoNovel(root: string): void {
  const demo = path.join(root, "examples/demo-novel");
  assert.ok(fs.existsSync(demo), "demo-novel fixture present");
  const md = walkMarkdown(demo).filter((f) => f.rel.endsWith(".md"));
  const defined = wikiDefinitionsFromFiles(md);
  assert.ok(defined.has("iskra"), "demo wiki defines Iskra");
  const broken = findBrokenWikiLinksInFiles(md, defined);
  assert.strictEqual(broken.length, 0, `demo wiki broken links: ${broken.map((b) => b.link).join(", ")}`);

  const chapter = fs.readFileSync(path.join(demo, "drafts/ch01.md"), "utf8");
  const { body } = parseFrontmatter(chapter);
  const contract = JSON.parse(fs.readFileSync(path.join(demo, "drafts/contracts/ch01.json"), "utf8"));
  const flags = auditContract(body, contract);
  assert.ok(Array.isArray(flags), "demo contract audit returns flags");
}

export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension("kuuratsanik.novel-studio");
  assert.ok(ext, "novel-studio extension should be present");
  await ext!.activate();
  assert.ok(ext!.isActive, "novel-studio should activate");

  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes("novelStudio.continueScene"), "continueScene command registered");
  assert.ok(commands.includes("novelStudio.exportEpub"), "exportEpub command registered");
  assert.ok(commands.includes("novelStudio.auditAll"), "auditAll command registered");
  assert.ok(commands.includes("novelStudio.auditContinuity"), "auditContinuity command registered");
  assert.ok(commands.includes("novelStudio.applyMaximumLimitsPreset"), "applyMaximumLimitsPreset command registered");
  assert.ok(commands.includes("novelStudio.graphExplorer"), "graphExplorer command registered");
  assert.ok(commands.includes("novelStudio.chapterTimeline"), "chapterTimeline command registered");
  assert.ok(commands.includes("novelStudio.refreshTimeline"), "refreshTimeline command registered");
  assert.ok(commands.includes("novelStudio.openTimelineChapter"), "openTimelineChapter command registered");
  assert.ok(commands.includes("novelStudio.writeScene"), "writeScene command registered");
  assert.ok(commands.includes("novelStudio.importDocx"), "importDocx command registered");
  assert.ok(commands.includes("novelStudio.exportLora"), "exportLora command registered");
  assert.ok(commands.includes("novelStudio.audiobookBatch"), "audiobookBatch command registered");

  const root = ext!.extensionPath;
  auditDemoNovel(root);

  const folders = vscode.workspace.workspaceFolders;
  if (folders?.length) {
    const open = folders[0].uri.fsPath;
    if (fs.existsSync(path.join(open, "examples/demo-novel/drafts/ch01.md"))) {
      auditDemoNovel(open);
    } else if (
      fs.existsSync(path.join(open, "drafts/ch01.md")) &&
      fs.existsSync(path.join(open, "codex/characters.md"))
    ) {
      const md: { rel: string; text: string }[] = [];
      const walk = (dir: string, prefix = "") => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = prefix ? `${prefix}/${e.name}` : e.name;
          const abs = path.join(dir, e.name);
          if (e.isDirectory()) walk(abs, rel);
          else if (e.name.endsWith(".md")) md.push({ rel, text: fs.readFileSync(abs, "utf8") });
        }
      };
      walk(open);
      const defined = wikiDefinitionsFromFiles(md);
      const broken = findBrokenWikiLinksInFiles(md, defined);
      assert.ok(Array.isArray(broken), "open workspace wiki helper runs");
    }
  }
}
