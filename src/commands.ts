import * as vscode from "vscode";
import { TextRouter } from "./services/textProviders";
import { KeyManager } from "./services/keyManager";
import { AudioService } from "./services/audioService";
import { ContinuityDiagnostics } from "./services/diagnostics";
import { packContext } from "./services/contextPacker";
import { loadPrompt, ensurePromptLibrary, listPrompts } from "./services/prompts";
import { logUsage } from "./services/usage";
import { REVISION_MODES, RevisionMode } from "./services/revisionModes";
import { formatDiff, wordDiff } from "./services/diffUtil";
import {
  LOCAL_TEXT_PROVIDERS,
  ModelTask,
  resolveModelForTask,
  resolveTextModel,
} from "./services/modelDefaults";
import { automationSettings, probeLocalEngine } from "./services/automation";
import { ensureSceneContract } from "./services/autoContract";
import { beginGeneration, cancelGeneration, endGeneration, isGenerating } from "./services/generationQueue";
import { isUnrestrictedOnly, applyUnrestrictedPreset, blockCloud } from "./services/unrestrictedMode";
import { speakLocal } from "./services/localTts";
import { continueSceneNeedsEditorHint, continueScenePrompt } from "./services/novelChatLogic";

export function selection(): string {
  const ed = vscode.window.activeTextEditor;
  return ed ? ed.document.getText(ed.selection) : "";
}

export function activeText(): string {
  return vscode.window.activeTextEditor?.document.getText() || "";
}

export function insert(text: string) {
  const ed = vscode.window.activeTextEditor;
  if (!ed) throw new Error("Open a Markdown file first.");
  const pos = ed.selection.active;
  void ed.edit((b) => b.insert(pos, `\n\n${text}\n\n`));
}

export function replaceSel(text: string) {
  const ed = vscode.window.activeTextEditor;
  if (!ed || ed.selection.isEmpty) throw new Error("Select text first.");
  void ed.edit((b) => b.replace(ed.selection, text));
}

export async function pickRoute(
  keys: KeyManager,
  task: ModelTask = "writer",
): Promise<{ provider: string; model: string; localUrl: string }> {
  const cfg = vscode.workspace.getConfiguration("novelStudio");
  const deepModel = cfg.get<string>("deepModel") || cfg.get<string>("writerModel") || "qwen2.5:32b-instruct";
  if (isUnrestrictedOnly()) {
    const localUrl = cfg.get<string>("localTextUrl") || "http://127.0.0.1:11434";
    const fastModel = cfg.get<string>("fastModel") || "qwen2.5:7b-instruct";
    const writerModel = cfg.get<string>("writerModel") || "qwen2.5:32b-instruct";
    const forced = cfg.get<string>("defaultProvider") || "ollama";
    const provider = forced === "kobold" ? "kobold" : "ollama";
    return {
      provider,
      model: resolveModelForTask(provider, task, fastModel, writerModel, deepModel),
      localUrl,
    };
  }
  const offline = cfg.get<boolean>("offlineFirst") ?? false;
  const forced = cfg.get<string>("defaultProvider") || "";
  const defaultModel = cfg.get<string>("defaultModel") || "";
  const fastModel = cfg.get<string>("fastModel") || "qwen2.5:7b-instruct";
  const writerModel = cfg.get<string>("writerModel") || "qwen2.5:32b-instruct";
  const localUrl = cfg.get<string>("localTextUrl") || "http://127.0.0.1:11434";
  const auto = automationSettings();

  let provider = "ollama";
  if (forced && forced !== "auto") {
    provider = forced;
  } else if ((auto.offlineFirst || auto.fullyAutomatic) && (await probeLocalEngine(localUrl))) {
    provider = "ollama";
  } else {
    const hasCloud =
      (await keys.hasKey("openrouter")) ||
      (await keys.hasKey("anthropic")) ||
      (await keys.hasKey("openai")) ||
      (await keys.hasKey("novelai"));
    if (offline || !hasCloud) {
      provider = "ollama";
    } else if (await keys.hasKey("anthropic")) {
      provider = "anthropic";
    } else if (await keys.hasKey("openrouter")) {
      provider = "openrouter";
    } else if (await keys.hasKey("openai")) {
      provider = "openai";
    } else {
      provider = "novelai";
    }
  }

  const model = LOCAL_TEXT_PROVIDERS.has(provider)
    ? resolveModelForTask(provider, task, fastModel, writerModel, deepModel)
    : resolveTextModel(provider, defaultModel || "auto");

  return { provider, model, localUrl };
}

export function cancelGenerationCmd(): void {
  if (!isGenerating()) {
    vscode.window.showInformationMessage("No generation in progress.");
    return;
  }
  cancelGeneration();
  vscode.window.showInformationMessage("Generation cancelled.");
}

export async function applyUnrestrictedPresetCmd(): Promise<void> {
  const keys = await applyUnrestrictedPreset();
  vscode.window.showInformationMessage(`Unrestricted preset applied (${keys.length} settings). Use Ollama locally.`);
}

export async function applyMaximumLimitsPresetCmd(): Promise<void> {
  const { applyMaximumLimitsPreset } = await import("./services/maximumLimits");
  const keys = await applyMaximumLimitsPreset();
  vscode.window.showInformationMessage(`2026–2027 Maximum Limits preset applied (${keys.length} settings).`);
}

export async function narrateWithFallback(audio: AudioService, src: string): Promise<string> {
  const cfg = vscode.workspace.getConfiguration("novelStudio");
  const localFirst = cfg.get<boolean>("localTtsFirst") ?? true;
  if (localFirst || isUnrestrictedOnly()) {
    const rel = await speakLocal(src);
    if (rel) return rel;
    if (isUnrestrictedOnly()) {
      throw new Error("Local TTS unavailable. Install piper, espeak, or pico2wave.");
    }
  }
  blockCloud();
  return audio.speak(src, "openai");
}

export async function generatePacked(
  text: TextRouter,
  keys: KeyManager,
  prompt: string,
  systemPrompt: string,
  onToken?: (chunk: string) => void,
  task: ModelTask = "writer",
) {
  const signal = beginGeneration();
  try {
    const route = await pickRoute(keys, task);
    const privacy = vscode.workspace.getConfiguration("novelStudio").get<boolean>("privacyLocalCodex") ?? false;
    const stream = vscode.workspace.getConfiguration("novelStudio").get<boolean>("streamGeneration") ?? true;
    const cloud = !LOCAL_TEXT_PROVIDERS.has(route.provider);
    const context = await packContext({
      prompt,
      selection: selection(),
      openText: activeText(),
      useRag: !(privacy && cloud),
      useBible: !(privacy && cloud),
      useStyle: true,
      allowException: false,
      ollamaUrl: route.localUrl,
    });
    const out = await text.generate({
      provider: route.provider,
      model: route.model,
      localUrl: route.localUrl,
      prompt,
      systemPrompt,
      context,
      stream: stream && !!onToken && LOCAL_TEXT_PROVIDERS.has(route.provider),
      onToken,
      signal,
      task,
    });
    await logUsage({
      provider: route.provider,
      model: route.model,
      promptChars: prompt.length + context.length,
      outputChars: out.length,
    }).catch(() => undefined);
    return out;
  } catch (err) {
    if (signal.aborted) throw new Error("Generation cancelled.");
    throw err;
  } finally {
    endGeneration();
  }
}

/**
 * Shared Continue Scene insertion: stream into the active editor, or insert after generate.
 * Palette @novel Continue calls this via continueScene so the write path cannot drift.
 */
export async function insertContinuationAtCursor(
  text: TextRouter,
  keys: KeyManager,
  diagnostics?: import("./services/diagnostics").ContinuityDiagnostics,
): Promise<string> {
  const ed = vscode.window.activeTextEditor;
  if (!ed) throw new Error(continueSceneNeedsEditorHint());
  const sys = await loadPrompt("continue");
  const prompt = continueScenePrompt(selection(), activeText());
  const streamOn = vscode.workspace.getConfiguration("novelStudio").get<boolean>("streamGeneration") ?? true;
  let out: string;
  if (streamOn) {
    const { StreamInserter } = await import("./services/streamInserter");
    const sink = new StreamInserter(ed);
    await sink.begin();
    out = await generatePacked(text, keys, prompt, sys, (chunk) => void sink.push(chunk), "writer");
    out = await sink.finish();
  } else {
    out = await generatePacked(text, keys, prompt, sys);
    insert(out);
  }
  const { reviewAndApply } = await import("./services/statePatch");
  const msg = await reviewAndApply(out);
  const auto = automationSettings();
  if (auto.autoAuditOnSave && diagnostics) await diagnostics.runOnEditor();
  if (msg && !msg.startsWith("No state") && !auto.autoApplyStatePatches) {
    vscode.window.showInformationMessage(msg);
  }
  return out;
}

export async function continueScene(text: TextRouter, keys: KeyManager, diagnostics?: import("./services/diagnostics").ContinuityDiagnostics) {
  if (!vscode.window.activeTextEditor) throw new Error(continueSceneNeedsEditorHint());
  const { currentDraftRel } = await import("./services/contracts");
  const rel = currentDraftRel();
  if (rel) await ensureSceneContract(rel);
  await insertContinuationAtCursor(text, keys, diagnostics);
}

export async function expandSelection(text: TextRouter, keys: KeyManager) {
  const src = selection();
  if (!src) throw new Error("Select a beat to expand.");
  const out = await generatePacked(text, keys, src, await loadPrompt("expand"));
  insert(out);
}

export async function diffRewrite(text: TextRouter, keys: KeyManager) {
  const src = selection();
  if (!src) throw new Error("Select text to rewrite.");
  const out = await generatePacked(text, keys, src, await loadPrompt("rewrite"));
  const auto = automationSettings();
  if (auto.autoApplyRewrites) {
    replaceSel(out);
    return;
  }
  const shown = formatDiff(wordDiff(src, out));
  const pick = await vscode.window.showQuickPick(["Apply rewrite", "Keep original"], { title: shown.slice(0, 80) });
  if (pick === "Apply rewrite") replaceSel(out);
}

export async function multiAgent(text: TextRouter, keys: KeyManager) {
  const src = selection() || activeText().slice(-2000);
  const draft = await generatePacked(text, keys, src, "Role: writer. Continue the scene.", undefined, "writer");
  const edited = await generatePacked(text, keys, draft, "Role: editor. Tighten only.", undefined, "fast");
  const auto = automationSettings();
  const final = auto.fullyAutomatic
    ? await generatePacked(text, keys, edited, await loadPrompt("continuity"), undefined, "fast")
    : edited;
  insert(final);
}

export async function runOrchestratorCmd(
  profile: import("./services/orchestrator").OrchestratorProfile,
  diagnostics?: ContinuityDiagnostics,
) {
  const { runOrchestrator } = await import("./services/orchestrator");
  const result = await runOrchestrator(profile, diagnostics);
  const errors = result.tasks.filter((t) => t.status === "error").length;
  const ok = result.tasks.filter((t) => t.status === "ok").length;
  vscode.window.showInformationMessage(
    `Orchestrator (${profile}): ${ok} ok, ${errors} error(s). See compile/orchestrator-report.md`,
  );
}

export async function writeSceneCmd(
  text: TextRouter,
  keys: KeyManager,
  diagnostics?: ContinuityDiagnostics,
) {
  const { runScenePipeline } = await import("./services/scenePipeline");
  const msg = await runScenePipeline(text, keys, diagnostics);
  vscode.window.showInformationMessage(msg);
}

export async function fixContinuityCmd(
  text: TextRouter,
  keys: KeyManager,
  message: string,
  uri: string,
  range: vscode.Range,
) {
  const { fixContinuityIssue } = await import("./services/continuityFixes");
  await fixContinuityIssue(text, keys, message, uri, range);
}

export async function runAudit(diagnostics: ContinuityDiagnostics) {
  const n = await diagnostics.runOnEditor();
  vscode.window.showInformationMessage(`Continuity flags: ${n}`);
}

export async function auditAllCmd(
  diagnostics: ContinuityDiagnostics,
  grammar?: import("./services/grammarDiagnostics").GrammarDiagnostics,
) {
  const summary = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Novel Studio: Audit all drafts",
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: "Continuity + grammar + links…" });
      const { writeAuditAllReport, openAuditAllReport } = await import("./services/auditAll");
      const result = await writeAuditAllReport();
      progress.report({ message: "Publishing Problems panel…" });
      await diagnostics.runOnAllDrafts();
      await grammar?.runOnAllDrafts();
      await openAuditAllReport();
      return result;
    },
  );
  vscode.window.showInformationMessage(
    `Audit all: ${summary.continuityFlags} continuity · ${summary.grammarFlags} grammar · ${summary.brokenLinks} broken links · ${summary.contractsReady}/${summary.chapters} contracts → ${summary.reportPath}`,
  );
}

export async function compileAll() {
  const { compileManuscript } = await import("./services/compiler");
  vscode.window.showInformationMessage((await compileManuscript()).join(", "));
}

export async function exportHtmlCmd() {
  const { exportHtml } = await import("./services/compiler");
  const rel = await exportHtml();
  vscode.window.showInformationMessage(`HTML exported to ${rel}`);
}

export async function exportPdfCmd() {
  const { exportPdf } = await import("./services/compiler");
  const rel = await exportPdf();
  vscode.window.showInformationMessage(`PDF export: ${rel}`);
}

export async function exportLora() {
  const { exportLoraJsonl } = await import("./services/loraExport");
  vscode.window.showInformationMessage(await exportLoraJsonl());
}

export async function batchAudiobook(audio: AudioService) {
  const cfg = vscode.workspace.getConfiguration("novelStudio");
  const batchAll = cfg.get<boolean>("audiobookBatchAll") ?? true;
  if (batchAll) {
    const { batchNarrateChapters } = await import("./services/audiobookBatch");
    const msg = await batchNarrateChapters((text, slug) => narrateWithFallback(audio, text));
    vscode.window.showInformationMessage(msg);
    return;
  }
  const src = selection() || activeText();
  const rel = await narrateWithFallback(audio, src);
  insert(`[narration](${rel})`);
}

export async function graphExplorerCmd() {
  const { summarizeGraph, graphToMarkdown } = await import("./services/graphExplorer");
  const { writeWorkspaceFile } = await import("./services/workspaceIo");
  const summary = await summarizeGraph();
  await writeWorkspaceFile("compile/graph-summary.md", graphToMarkdown(summary));
  vscode.window.showInformationMessage(
    `Graph: ${summary.characters.length} characters, ${summary.chapters.length} chapters, ${summary.orphanCharacters.length} orphan(s)`,
  );
}

export async function grammarLintCmd() {
  const { writeGrammarReport } = await import("./services/grammarLint");
  const dest = await writeGrammarReport();
  vscode.window.showInformationMessage(`Grammar lint: ${dest}`);
}

export async function exportTypstCmd() {
  const { exportTypst } = await import("./services/compiler");
  const rel = await exportTypst();
  vscode.window.showInformationMessage(`Typst export: ${rel}`);
}

export async function chapterTimelineCmd() {
  const { openChapterTimeline } = await import("./services/chapterTimeline");
  await openChapterTimeline();
}

export async function pickPromptAndRun(text: TextRouter, keys: KeyManager, name?: string) {
  const names = await listPrompts();
  const pick = name || (await vscode.window.showQuickPick(names, { title: "Prompt" }));
  if (!pick) return;
  const out = await generatePacked(text, keys, selection() || activeText().slice(-1200), await loadPrompt(pick));
  insert(out);
}

export async function seedStudioFiles() {
  await ensurePromptLibrary();
  const { ensureBeats } = await import("./services/beats");
  await ensureBeats();
}

export async function revisionPass(text: TextRouter, keys: KeyManager) {
  const auto = automationSettings();
  let mode = (await vscode.window.showQuickPick(Object.keys(REVISION_MODES))) as RevisionMode | undefined;
  if (!mode && auto.fullyAutomatic) mode = "cut10";
  if (!mode) return;
  const src = selection() || activeText();
  const out = await generatePacked(text, keys, src, REVISION_MODES[mode]);
  insert(`<!-- ${mode} -->\n${out}`);
}

export async function polishSelectionCmd(text: TextRouter, keys: KeyManager) {
  const src = selection();
  if (!src) throw new Error("Select prose to polish.");
  const out = await generatePacked(text, keys, src, await loadPrompt("polish"));
  replaceSel(out);
}

export async function pickModelCmd(keys: KeyManager) {
  const cfg = vscode.workspace.getConfiguration("novelStudio");
  const localUrl = cfg.get<string>("localTextUrl") || "http://127.0.0.1:11434";
  const { listOllamaModels } = await import("./services/ollamaDiscovery");
  const models = await listOllamaModels(localUrl);
  const pick = await vscode.window.showQuickPick(models.length ? models : ["qwen2.5:32b-instruct"], {
    title: "Local model",
  });
  if (!pick) return;
  await cfg.update("defaultModel", pick, vscode.ConfigurationTarget.Workspace);
  vscode.window.showInformationMessage(`Default model set to ${pick}`);
}

export async function brokenLinksCmd() {
  const { writeBrokenLinkReport } = await import("./services/brokenLinks");
  vscode.window.showInformationMessage(await writeBrokenLinkReport());
}

export async function wikiIndexCmd() {
  const { buildWikiIndex } = await import("./services/wikiIndex");
  const { writeWorkspaceFile } = await import("./services/workspaceIo");
  const { report } = await buildWikiIndex();
  await writeWorkspaceFile("compile/wiki-index.md", `# Wiki index\n\n${report}\n`);
  vscode.window.showInformationMessage("Wrote compile/wiki-index.md");
}

export async function rebuildEmbeddingsCmd() {
  const localUrl = vscode.workspace.getConfiguration("novelStudio").get<string>("localTextUrl") || "http://127.0.0.1:11434";
  const { rebuildEmbeddings } = await import("./services/embeddings");
  const n = await rebuildEmbeddings(localUrl);
  vscode.window.showInformationMessage(`Indexed ${n} embedding chunk(s) to .novel-studio/embeddings.json`);
}

export async function exportEpubCmd() {
  const { exportEpub } = await import("./services/epubExport");
  vscode.window.showInformationMessage(`EPUB: ${await exportEpub()}`);
}

export async function compareSnapshotCmd() {
  const { compareSnapshot } = await import("./services/branches");
  await compareSnapshot();
}

export async function seedState() {
  const { seedStateFromCodex } = await import("./services/stateMachine");
  const state = await seedStateFromCodex();
  vscode.window.showInformationMessage(`State machine: ${state.characters.length} character(s)`);
}

export async function seedContractCmd() {
  const { seedContract } = await import("./services/contracts");
  vscode.window.showInformationMessage(`Contract: ${await seedContract()}`);
}

export async function buildVoices() {
  const { buildVoiceModels } = await import("./services/characterVoice");
  vscode.window.showInformationMessage(`Voice models: ${(await buildVoiceModels()).length}`);
}

export async function outlineSyncCmd() {
  const { syncOutlineToDrafts } = await import("./services/outlineSync");
  vscode.window.showInformationMessage(await syncOutlineToDrafts());
}

export async function analyticsCmd() {
  const { writeAnalytics } = await import("./services/analytics");
  await writeAnalytics();
  vscode.window.showInformationMessage("Wrote compile/analytics.md");
}

export async function snapshotCmd() {
  const { snapshotBranch } = await import("./services/branches");
  vscode.window.showInformationMessage(`Snapshot ${await snapshotBranch()}`);
}

export async function mergeCmd() {
  const { mergeBranch } = await import("./services/branches");
  const msg = await mergeBranch();
  if (msg) vscode.window.showInformationMessage(msg);
}

export async function researchCmd() {
  const { clipResearch } = await import("./services/research");
  vscode.window.showInformationMessage(await clipResearch());
}

export async function publishCmd() {
  const { publishPackage } = await import("./services/publish");
  vscode.window.showInformationMessage(await publishPackage());
}

export async function commentCmd() {
  const { addComment } = await import("./services/comments");
  vscode.window.showInformationMessage(await addComment());
}

export async function evalCmd() {
  const { runEval } = await import("./services/evalHarness");
  vscode.window.showInformationMessage((await runEval()).slice(0, 140));
}

export async function readAloudCmd() {
  const { readAloudReport } = await import("./services/readAloudQa");
  await readAloudReport();
  vscode.window.showInformationMessage("Wrote compile/read-aloud-qa.md");
}

export async function bootstrapCmd() {
  const title = await vscode.window.showInputBox({ prompt: "Novel title", value: "Untitled Novel" });
  const { bootstrapWorkspace } = await import("./services/bootstrap");
  vscode.window.showInformationMessage(await bootstrapWorkspace(title || "Untitled Novel"));
}

export async function importDocxCmd() {
  const { importDocx } = await import("./services/importDocx");
  const msg = await importDocx();
  if (msg) vscode.window.showInformationMessage(msg);
}

export async function archiveCmd() {
  const { archiveProject } = await import("./services/archive");
  vscode.window.showInformationMessage(`Archive: ${await archiveProject()}`);
}

export async function applyStateFromSelection() {
  const { reviewAndApply } = await import("./services/statePatch");
  vscode.window.showInformationMessage(await reviewAndApply(selection() || activeText()));
}

export async function runTestsCmd() {
  const { runUnitTests } = await import("./test/unit");
  vscode.window.showInformationMessage(runUnitTests());
}
