import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { findBrokenWikiLinksInFiles, wikiDefinitionsFromFiles } from "../../../services/wikiUtil";
import { auditContract } from "../../../services/contractAudit";
import { parseFrontmatter } from "../../../services/frontmatter";
import { writeAuditAllReport } from "../../../services/auditAll";

const SKIP_WIKI_DIRS = new Set(["compile", "prompts", ".novel-studio", "node_modules", "out"]);

function walkMarkdown(dir: string, prefix = ""): { rel: string; text: string }[] {
  const files: { rel: string; text: string }[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_WIKI_DIRS.has(e.name) || e.name.startsWith(".")) continue;
      files.push(...walkMarkdown(abs, rel));
    } else if (e.name.endsWith(".md")) files.push({ rel, text: fs.readFileSync(abs, "utf8") });
    else if (e.name.endsWith(".json") && prefix.includes("contracts")) {
      files.push({ rel, text: fs.readFileSync(abs, "utf8") });
    }
  }
  return files;
}

function assertZeroBrokenWikiLinks(root: string, label: string): void {
  const md = walkMarkdown(root).filter((f) => f.rel.endsWith(".md"));
  const defined = wikiDefinitionsFromFiles(md);
  assert.ok(defined.has("iskra"), `${label} wiki defines Iskra`);
  const broken = findBrokenWikiLinksInFiles(md, defined);
  assert.strictEqual(broken.length, 0, `${label} wiki broken links: ${broken.map((b) => b.link).join(", ")}`);
}

function auditDemoNovel(root: string): void {
  const demo = path.join(root, "examples/demo-novel");
  assert.ok(fs.existsSync(demo), "demo-novel fixture present");
  assertZeroBrokenWikiLinks(demo, "demo-novel");

  const chapter = fs.readFileSync(path.join(demo, "drafts/ch01.md"), "utf8");
  const { body } = parseFrontmatter(chapter);
  const contract = JSON.parse(fs.readFileSync(path.join(demo, "drafts/contracts/ch01.json"), "utf8"));
  const flags = auditContract(body, contract);
  assert.ok(Array.isArray(flags), "demo contract audit returns flags");
}

function demoNovelWorkspace(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, "integration host should open a workspace folder");
  const open = folder!.uri.fsPath;
  assert.ok(
    fs.existsSync(path.join(open, "drafts/ch01.md")) && fs.existsSync(path.join(open, "codex/characters.md")),
    `workspace should be examples/demo-novel, got ${open}`,
  );
  return open;
}

function cleanupCompile(demoRoot: string): void {
  const compileDir = path.join(demoRoot, "compile");
  if (fs.existsSync(compileDir)) {
    fs.rmSync(compileDir, { recursive: true, force: true });
  }
}

async function auditAllDemoNovel(demoRoot: string): Promise<void> {
  // Prefer writeAuditAllReport: novelStudio.auditAll also opens the report editor.
  // The palette command must still be registered (asserted in run()).
  const summary = await writeAuditAllReport();
  assert.strictEqual(summary.reportPath, "compile/audit-all.md", "audit-all report path");
  assert.strictEqual(summary.brokenLinks, 0, "audit-all summary reports zero broken wiki links");

  const reportAbs = path.join(demoRoot, "compile", "audit-all.md");
  assert.ok(fs.existsSync(reportAbs), "examples/demo-novel/compile/audit-all.md exists");
  const report = fs.readFileSync(reportAbs, "utf8");
  assert.ok(report.trim().length > 0, "audit-all report is non-empty");
  assert.ok(/Continuity/i.test(report), "audit-all report mentions continuity");
  assert.ok(/Grammar/i.test(report), "audit-all report mentions grammar");
  assert.ok(/wiki/i.test(report), "audit-all report mentions wiki");

  // After the report writes, compile/*.md can contain the literal `[[links]]`
  // from the broken-link report boilerplate. Scan manuscript files only.
  assertZeroBrokenWikiLinks(demoRoot, "open demo-novel workspace");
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
  assert.ok(commands.includes("novelStudio.novelContinue"), "novelContinue palette command registered");
  assert.ok(commands.includes("novelStudio.novelAudit"), "novelAudit palette command registered");
  assert.ok(commands.includes("novelStudio.novelContract"), "novelContract palette command registered");

  const root = ext!.extensionPath;
  auditDemoNovel(root);

  const demoRoot = demoNovelWorkspace();
  try {
    await auditAllDemoNovel(demoRoot);
    await vscode.commands.executeCommand("novelStudio.openTimelineChapter", "drafts/ch01.md");
    const opened = vscode.window.activeTextEditor?.document.uri.fsPath || "";
    assert.ok(opened.replace(/\\/g, "/").endsWith("drafts/ch01.md"), "timeline click opens drafts/ch01.md");
  } finally {
    cleanupCompile(demoRoot);
  }
}
