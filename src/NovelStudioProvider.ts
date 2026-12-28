import * as vscode from "vscode";
import { KeyManager } from "./services/keyManager";
import { ContinuityDiagnostics } from "./services/diagnostics";
import { TextRouter } from "./services/textProviders";
import { generateFromTool, StudioTool } from "./services/studioHub";
import { appendToCodex } from "./services/codexWriter";
import { automationSettings } from "./services/automation";
import { contractReady, currentDraftRel, loadContract, saveContract, SceneContract } from "./services/contracts";
import { ensureSceneContract } from "./services/autoContract";
import { getAnalyticsSnapshot } from "./services/analytics";
import { pickRoute } from "./commands";
import { uriFor } from "./services/workspaceIo";
import {
  getOrchestratorProgress,
  runOrchestrator,
  OrchestratorProfile,
} from "./services/orchestrator";
import { summarizeGraph } from "./services/graphExplorer";
import { listPrompts } from "./services/prompts";

export interface StudioHubDeps {
  keys: KeyManager;
  diagnostics: ContinuityDiagnostics;
  text: TextRouter;
}

export class NovelStudioProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "novelStudio.sidebar";
  private _view?: vscode.WebviewView;

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _deps: StudioHubDeps,
  ) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken,
  ) {
    this._view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };
    webviewView.webview.html = this._getHtmlForWebview();
    void this._sendContract();
    void this._sendRoute();
    void this._sendOrchestrator();

    webviewView.webview.onDidReceiveMessage(async (data) => {
      try {
        switch (data.type) {
          case "generate": {
            this._post({ type: "status", busy: true, message: "Generating…" });
            let streamBuf = "";
            const streamOn = vscode.workspace.getConfiguration("novelStudio").get<boolean>("streamGeneration") ?? true;
            const onToken = streamOn
              ? (chunk: string) => {
                  streamBuf += chunk;
                  this._post({ type: "stream", text: streamBuf });
                }
              : undefined;
            const result = await generateFromTool(
              this._deps.text,
              this._deps.keys,
              data.tool as StudioTool,
              data.fields || {},
              this._deps.diagnostics,
              onToken,
              !!data.force,
            );
            this._post({
              type: "generated",
              text: result.output,
              route: result.route,
              busy: false,
              message: `Routed to ${result.route}`,
            });
            break;
          }
          case "cancel": {
            await vscode.commands.executeCommand("novelStudio.cancelGeneration");
            this._post({ type: "status", busy: false, message: "Cancelled." });
            break;
          }
          case "loadRoute": {
            await this._sendRoute();
            break;
          }
          case "pickModel": {
            await vscode.commands.executeCommand("novelStudio.pickModel");
            await this._sendRoute();
            break;
          }
          case "workflow": {
            this._post({ type: "status", busy: true, message: `Running ${data.action}…` });
            const map: Record<string, string> = {
              compile: "novelStudio.compileManuscript",
              html: "novelStudio.exportHtml",
              pdf: "novelStudio.exportPdf",
              epub: "novelStudio.exportEpub",
              typst: "novelStudio.exportTypst",
              outline: "novelStudio.outlineSync",
              embeddings: "novelStudio.rebuildEmbeddings",
              snapshot: "novelStudio.compareSnapshot",
              publish: "novelStudio.publishPackage",
              audit: "novelStudio.auditContinuity",
              auditAll: "novelStudio.auditAll",
              writeScene: "novelStudio.writeScene",
              grammar: "novelStudio.grammarLint",
              timeline: "novelStudio.chapterTimeline",
            };
            const cmd = map[String(data.action)];
            if (!cmd) throw new Error(`Unknown workflow action: ${data.action}`);
            await vscode.commands.executeCommand(cmd);
            this._post({ type: "status", busy: false, message: `Done: ${data.action}` });
            break;
          }
          case "openChapter": {
            const rel = String(data.rel || "");
            if (!rel) return;
            const doc = await vscode.workspace.openTextDocument(uriFor(rel));
            await vscode.window.showTextDocument(doc);
            break;
          }
          case "routeOutput": {
            await this._manualRoute(data.tool as StudioTool, data.fields || {}, data.text || "");
            this._post({ type: "status", busy: false, message: "Routed output." });
            break;
          }
          case "insertProse": {
            await this._insertProse(data.text);
            break;
          }
          case "replaceSelection": {
            await this._replaceSelection(data.text);
            break;
          }
          case "appendToCodex": {
            await appendToCodex(data.filename, data.header, data.content);
            vscode.window.showInformationMessage(`Saved to codex/${data.filename}`);
            break;
          }
          case "loadContract": {
            await this._sendContract();
            break;
          }
          case "saveContract": {
            const rel = currentDraftRel();
            if (!rel) throw new Error("Open a drafts/*.md file to save its contract.");
            const contract: SceneContract = {
              goal: String(data.goal || ""),
              conflict: String(data.conflict || ""),
              turn: String(data.turn || ""),
              exit: String(data.exit || ""),
              mustInclude: String(data.mustInclude || "")
                .split(",")
                .map((s: string) => s.trim())
                .filter(Boolean),
              mustNot: String(data.mustNot || "")
                .split(",")
                .map((s: string) => s.trim())
                .filter(Boolean),
            };
            await saveContract(rel, contract);
            this._post({ type: "contractSaved", ready: contractReady(contract), message: "Contract saved." });
            break;
          }
          case "inferContract": {
            const rel = currentDraftRel();
            if (!rel) throw new Error("Open a draft chapter first.");
            const inferred = await ensureSceneContract(rel);
            this._post({ type: "contractLoaded", contract: inferred, ready: contractReady(inferred), draft: rel });
            break;
          }
          case "loadAnalytics": {
            await this._sendAnalytics();
            break;
          }
          case "refreshAnalyticsFile": {
            const { writeAnalytics } = await import("./services/analytics");
            await writeAnalytics();
            await this._sendAnalytics();
            this._post({ type: "status", busy: false, message: "Wrote compile/analytics.md" });
            break;
          }
          case "loadOrchestrator": {
            await this._sendOrchestrator();
            break;
          }
          case "orchestrate": {
            const profile = String(data.profile || "full") as OrchestratorProfile;
            this._post({ type: "orchestratorProgress", running: true, profile });
            const result = await runOrchestrator(profile, this._deps.diagnostics, (task) => {
              this._post({ type: "orchestratorTask", task });
            });
            this._post({ type: "orchestratorDone", result });
            await this._sendOrchestrator();
            break;
          }
          case "unrestrictedPreset": {
            await vscode.commands.executeCommand("novelStudio.applyUnrestrictedPreset");
            await this._sendRoute();
            this._post({ type: "status", busy: false, message: "Unrestricted-only preset applied." });
            break;
          }
          case "maximumPreset": {
            await vscode.commands.executeCommand("novelStudio.applyMaximumLimitsPreset");
            await this._sendRoute();
            this._post({ type: "status", busy: false, message: "2026–2027 Maximum Limits preset applied." });
            break;
          }
          case "loadGraph":
          case "graphExport": {
            const summary = await summarizeGraph();
            if (data.type === "graphExport") {
              const { graphToMarkdown } = await import("./services/graphExplorer");
              const { writeWorkspaceFile } = await import("./services/workspaceIo");
              await writeWorkspaceFile("compile/graph-summary.md", graphToMarkdown(summary));
            }
            this._post({ type: "graphLoaded", summary });
            break;
          }
          case "loadPrompts": {
            const names = await listPrompts();
            this._post({ type: "promptsLoaded", names });
            break;
          }
          case "runPrompt": {
            const name = String(data.name || "");
            if (!name) return;
            const { pickPromptAndRun } = await import("./commands");
            await pickPromptAndRun(this._deps.text, this._deps.keys, name);
            this._post({ type: "status", busy: false, message: `Ran prompt: ${name}` });
            break;
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.toLowerCase().includes("contract incomplete")) {
          this._post({ type: "contractGate", message, busy: false });
          return;
        }
        this._post({ type: "status", busy: false, message, error: true });
        vscode.window.showErrorMessage(message);
      }
    });
  }

  public refreshOnEditorChange(): void {
    void this._sendContract();
    void this._sendAnalytics();
  }

  public refreshOrchestrator(): void {
    void this._sendOrchestrator();
  }

  private _sendOrchestrator() {
    const p = getOrchestratorProgress();
    this._post({ type: "orchestratorLoaded", progress: p });
  }

  private _post(payload: Record<string, unknown>) {
    this._view?.webview.postMessage(payload);
  }

  private async _sendRoute() {
    try {
      const route = await pickRoute(this._deps.keys);
      this._post({ type: "routeLoaded", provider: route.provider, model: route.model });
    } catch {
      this._post({ type: "routeLoaded", provider: "—", model: "—" });
    }
  }

  private async _sendAnalytics() {
    try {
      const snap = await getAnalyticsSnapshot();
      this._post({ type: "analyticsLoaded", snapshot: snap });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this._post({ type: "analyticsLoaded", snapshot: null, message });
    }
  }

  private async _sendContract() {
    const rel = currentDraftRel();
    if (!rel) {
      this._post({ type: "contractLoaded", contract: null, ready: false, draft: "" });
      return;
    }
    const loaded = await loadContract(rel);
    const contract = loaded?.contract || (await ensureSceneContract(rel));
    this._post({ type: "contractLoaded", contract, ready: contractReady(contract), draft: rel });
  }

  private async _insertProse(text: string) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) throw new Error("Open a Markdown draft to insert prose.");
    await editor.edit((editBuilder) => {
      editBuilder.insert(editor.selection.active, `\n\n${text}\n\n`);
    });
  }

  private async _replaceSelection(text: string) {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) throw new Error("Highlight text to replace first.");
    await editor.edit((editBuilder) => editBuilder.replace(editor.selection, text));
  }

  private async _manualRoute(tool: StudioTool, fields: Record<string, string>, text: string) {
    if (!text.trim()) return;
    if (tool === "charGen") {
      await appendToCodex("characters.md", fields.name || "New Character", text);
    } else if (tool === "worldGen") {
      const filename = fields.kind === "item" ? "items.md" : "world_lore.md";
      await appendToCodex(filename, fields.subject || "New Lore Entry", text);
    } else if (tool === "plotTwist") {
      const header = (fields.premise || "New Twist Set").split(/[.!?]/)[0];
      await appendToCodex("plot_ideas.md", header, text);
    } else if (tool === "rephraseGen") {
      await this._replaceSelection(text);
    } else {
      await this._insertProse(text);
    }
  }

  private _getHtmlForWebview(): string {
    const auto = automationSettings();
    const modeLabel = auto.fullyAutomatic ? "Automatic" : "Manual";
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { font-family: var(--vscode-font-family); padding: 10px; color: var(--vscode-foreground); }
    label { font-size: 11px; font-weight: bold; text-transform: uppercase; margin-top: 8px; display: block; }
    textarea, input, select { width: 100%; box-sizing: border-box; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); padding: 6px; margin-bottom: 6px; border-radius: 2px; }
    button { width: 100%; padding: 8px; margin-top: 6px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; cursor: pointer; border-radius: 2px; font-weight: 600; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button:disabled { opacity: 0.6; cursor: wait; }
    .btn-secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    .tool-panel { display: none; }
    .tool-panel.active { display: block; }
    hr { border: 0; height: 1px; background: var(--vscode-panel-border); margin: 12px 0; }
    h3 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; margin: 0 0 8px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 10px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); margin-bottom: 8px; }
    #status { font-size: 11px; min-height: 1.2em; margin: 6px 0; color: var(--vscode-descriptionForeground); }
    #status.error { color: var(--vscode-errorForeground); }
    .hint { font-size: 11px; color: var(--vscode-descriptionForeground); margin-bottom: 8px; }
    .tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
    .tab { flex: 1 1 45%; padding: 6px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-button-secondaryBackground); cursor: pointer; text-align: center; font-size: 11px; font-weight: 600; }
    .tab.active { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .hub-footer { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--vscode-panel-border); font-size: 11px; color: var(--vscode-descriptionForeground); }
    .workflow-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .workflow-grid button { margin-top: 0; font-size: 11px; padding: 6px; }
    #chapterList div { padding: 3px 0; cursor: pointer; }
    #chapterList div:hover { color: var(--vscode-textLink-foreground); }
    #contractGate { display: none; margin: 8px 0; padding: 8px; border: 1px solid var(--vscode-inputValidation-warningBorder); background: var(--vscode-inputValidation-warningBackground); font-size: 11px; }
    .hub-section { display: none; }
    .hub-section.active { display: block; }
    #contractReady { font-size: 11px; margin-bottom: 6px; }
    .metric { display: flex; justify-content: space-between; font-size: 12px; padding: 4px 0; border-bottom: 1px solid var(--vscode-panel-border); }
    .progress { height: 8px; background: var(--vscode-panel-border); border-radius: 4px; margin: 8px 0; overflow: hidden; }
    .progress > span { display: block; height: 100%; background: var(--vscode-button-background); }
    #chapterList { font-size: 11px; max-height: 180px; overflow-y: auto; }
    #chapterList div { padding: 3px 0; }
  </style>
</head>
<body>
  <span class="badge">${modeLabel} mode</span>
  <div class="tabs">
    <button class="tab active" data-tab="tools">Tools</button>
    <button class="tab" data-tab="contract">Contract</button>
    <button class="tab" data-tab="analytics">Analytics</button>
    <button class="tab" data-tab="workflow">Workflow</button>
    <button class="tab" data-tab="autopilot">Autopilot</button>
    <button class="tab" data-tab="graph">Graph</button>
    <button class="tab" data-tab="prompts">Prompts</button>
  </div>

  <section id="section-tools" class="hub-section active">
  <p class="hint">Fill a tool, click Generate. Output is written to your draft or codex automatically.</p>

  <label>Writing Tool</label>
  <select id="toolSelector">
    <option value="storyGen">Story & Scene Generator</option>
    <option value="charGen">Character Generator</option>
    <option value="worldGen">World Building & Items</option>
    <option value="dialogueGen">Dialogue Enhancer</option>
    <option value="rephraseGen">Developmental Editing / Rephrase</option>
    <option value="plotTwist">Plot Twist / Brainstorming</option>
  </select>

  <div id="panel-storyGen" class="tool-panel active">
    <label>Mode</label>
    <select id="sg_mode"><option value="scene">Scene</option><option value="chapter">Chapter</option><option value="beats">Beats</option></select>
    <label>Scene / Chapter Objective</label>
    <textarea id="sg_goal" rows="2" placeholder="Goal, stakes, and narrative obstacle"></textarea>
    <label>Active Characters & Tone</label>
    <input id="sg_chars" placeholder="Names, emotional state, tone" />
    <label>Ending Beat / Reveal</label>
    <input id="sg_ending" placeholder="Revelation or cliffhanger" />
  </div>

  <div id="panel-charGen" class="tool-panel">
    <label>Character Name & Archetype</label>
    <input id="cg_name" placeholder="e.g. Captain Rowan - Cynical Smuggler" />
    <label>Core Motivation & Internal Flaw</label>
    <textarea id="cg_flaw" rows="2"></textarea>
    <label>Distinct Quirks / Speech Patterns</label>
    <input id="cg_voice" />
  </div>

  <div id="panel-worldGen" class="tool-panel">
    <label>Kind</label>
    <select id="wg_kind"><option value="lore">Lore / location</option><option value="item">Item</option></select>
    <label>Subject</label>
    <input id="wg_subject" />
    <label>Physical & Sensory Rules</label>
    <textarea id="wg_rules" rows="2"></textarea>
  </div>

  <div id="panel-dialogueGen" class="tool-panel">
    <label>Mode</label>
    <select id="dg_mode"><option value="enhance">Enhance</option><option value="generate">Generate</option></select>
    <label>Speakers & Relationship</label>
    <input id="dg_speakers" />
    <label>Hidden Subtext</label>
    <textarea id="dg_subtext" rows="2"></textarea>
  </div>

  <div id="panel-rephraseGen" class="tool-panel">
    <label>Mode</label>
    <select id="rg_mode"><option value="devEdit">Developmental editing</option><option value="rephrase">Rephrase</option></select>
    <label>Target Tone</label>
    <input id="rg_tone" />
    <label>What to Cut / Preserve</label>
    <input id="rg_rules" />
  </div>

  <div id="panel-plotTwist" class="tool-panel">
    <label>What the Reader Believes</label>
    <textarea id="pt_premise" rows="2"></textarea>
    <label>What Must Stay True</label>
    <input id="pt_constraint" />
  </div>

  <div id="contractGate"><span id="gateMsg"></span><button class="btn-secondary" id="btnForceGenerate" style="margin-top:6px">Generate anyway</button></div>
  <button id="btnGenerate">Generate & Route Automatically</button>
  <button class="btn-secondary" id="btnStopGenerate">Stop generation</button>
  <div id="status"></div>

  <hr/>
  <h3>Output</h3>
  <textarea id="rawOutput" rows="6" placeholder="Generated prose appears here…" readonly></textarea>
  <button class="btn-secondary" id="btnRouteAction">Re-route Output Manually</button>
  </section>

  <section id="section-contract" class="hub-section">
    <p class="hint" id="contractDraft">Open a drafts/*.md file to edit its scene contract.</p>
    <div id="contractReady"></div>
    <label>Goal</label><textarea id="ct_goal" rows="2"></textarea>
    <label>Conflict</label><textarea id="ct_conflict" rows="2"></textarea>
    <label>Turn</label><textarea id="ct_turn" rows="2"></textarea>
    <label>Exit</label><textarea id="ct_exit" rows="2"></textarea>
    <label>Must include (comma-separated)</label><input id="ct_mustInclude" />
    <label>Must not (comma-separated)</label><input id="ct_mustNot" />
    <button id="btnInferContract" class="btn-secondary">Auto-infer from draft</button>
    <button id="btnSaveContract">Save contract</button>
  </section>

  <section id="section-analytics" class="hub-section">
    <p class="hint">Live stats from your workspace drafts and contracts.</p>
    <div class="metric"><span>Total words</span><strong id="an_words">—</strong></div>
    <div class="metric"><span>Target progress</span><strong id="an_progress">—</strong></div>
    <div class="progress"><span id="an_bar" style="width:0%"></span></div>
    <div class="metric"><span>Contracts ready</span><strong id="an_contracts">—</strong></div>
    <div class="metric"><span>Chapters</span><strong id="an_chapters">—</strong></div>
    <div class="metric"><span>Streak</span><strong id="an_streak">—</strong></div>
    <div class="metric"><span>Words today</span><strong id="an_today">—</strong></div>
    <h3>Chapters</h3>
    <div id="chapterList"></div>
    <button id="btnRefreshAnalytics" class="btn-secondary">Write compile/analytics.md</button>
  </section>

  <section id="section-autopilot" class="hub-section">
    <p class="hint">Coordinates all Novel Studio tasks across your workspace and local tools (Ollama, pandoc, zip).</p>
    <div id="orchStatus" class="metric"><span>Status</span><strong id="orch_state">—</strong></div>
    <div id="orchTaskList" style="font-size:11px;max-height:160px;overflow-y:auto;margin:8px 0;"></div>
    <div class="workflow-grid">
      <button data-orchestrate="startup">Startup</button>
      <button data-orchestrate="save">On-save batch</button>
      <button data-orchestrate="full">Full maintenance</button>
      <button data-orchestrate="publish">Publish pipeline</button>
    </div>
    <button id="btnUnrestrictedPreset" class="btn-secondary" style="margin-top:8px;width:100%">Apply unrestricted-only preset</button>
    <button id="btnMaximumPreset" class="btn-secondary" style="margin-top:6px;width:100%">2026–2027 Maximum Limits preset</button>
    <p class="hint">Maximum = unrestricted + deep pipeline + inline completions + grammar diagnostics. Run <strong>Maximum</strong> orchestrator for full local loop.</p>
    <div class="workflow-grid" style="margin-top:8px">
      <button data-orchestrate="maximum">Maximum pipeline</button>
    </div>
    <p class="hint">Reports: <code>compile/orchestrator-report.md</code></p>
  </section>

  <section id="section-graph" class="hub-section">
    <p class="hint">Manuscript graph from state + drafts. Rebuild on save orchestrator.</p>
    <div id="graphStats" class="metric"><span>Entities</span><strong id="graph_count">—</strong></div>
    <div id="graphOrphans" style="font-size:11px;margin:8px 0;"></div>
    <div id="graphChapters" style="font-size:11px;max-height:140px;overflow-y:auto;"></div>
    <button id="btnRefreshGraph" class="btn-secondary">Write compile/graph-summary.md</button>
  </section>

  <section id="section-prompts" class="hub-section">
    <p class="hint">Workspace prompts in <code>prompts/*.md</code></p>
    <div id="promptList" style="font-size:11px;"></div>
    <button id="btnRefreshPrompts" class="btn-secondary">Refresh prompt list</button>
  </section>

  <section id="section-workflow" class="hub-section">
    <p class="hint">One-click manuscript pipeline from the sidebar.</p>
    <div class="workflow-grid">
      <button data-action="compile">Compile manuscript</button>
      <button data-action="html">Export HTML</button>
      <button data-action="epub">Export EPUB</button>
      <button data-action="publish">Publish / KDP zip</button>
      <button data-action="outline">Outline sync</button>
      <button data-action="embeddings">Rebuild embeddings</button>
      <button data-action="snapshot">Compare snapshot</button>
      <button data-action="audit">Continuity audit</button>
      <button data-action="auditAll">Audit all drafts</button>
      <button data-action="writeScene">Scene pipeline</button>
      <button data-action="pdf">Export PDF</button>
      <button data-action="typst">Export Typst</button>
      <button data-action="grammar">Grammar lint</button>
      <button data-action="timeline">Chapter timeline</button>
    </div>
  </section>

  <div class="hub-footer">
    <div>Model: <strong id="hubModel">—</strong></div>
    <button class="btn-secondary" id="btnPickModel" style="margin-top:6px">Pick local model</button>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    const selector = document.getElementById('toolSelector');
    const statusEl = document.getElementById('status');
    const outputEl = document.getElementById('rawOutput');
    const btnGenerate = document.getElementById('btnGenerate');
    const btnRoute = document.getElementById('btnRouteAction');

    function fieldsForTool(tool) {
      if (tool === 'storyGen') return { mode: document.getElementById('sg_mode').value, goal: document.getElementById('sg_goal').value, chars: document.getElementById('sg_chars').value, ending: document.getElementById('sg_ending').value };
      if (tool === 'charGen') return { name: document.getElementById('cg_name').value, flaw: document.getElementById('cg_flaw').value, voice: document.getElementById('cg_voice').value };
      if (tool === 'worldGen') return { kind: document.getElementById('wg_kind').value, subject: document.getElementById('wg_subject').value, rules: document.getElementById('wg_rules').value };
      if (tool === 'dialogueGen') return { mode: document.getElementById('dg_mode').value, speakers: document.getElementById('dg_speakers').value, subtext: document.getElementById('dg_subtext').value };
      if (tool === 'rephraseGen') return { mode: document.getElementById('rg_mode').value, tone: document.getElementById('rg_tone').value, rules: document.getElementById('rg_rules').value };
      if (tool === 'plotTwist') return { premise: document.getElementById('pt_premise').value, constraint: document.getElementById('pt_constraint').value };
      return {};
    }

    selector.addEventListener('change', () => {
      document.querySelectorAll('.tool-panel').forEach(p => p.classList.remove('active'));
      document.getElementById('panel-' + selector.value).classList.add('active');
    });

    function doGenerate(force) {
      vscode.postMessage({ type: 'generate', tool: selector.value, fields: fieldsForTool(selector.value), force: !!force });
      document.getElementById('contractGate').style.display = 'none';
    }
    btnGenerate.addEventListener('click', () => doGenerate(false));
    document.getElementById('btnForceGenerate').addEventListener('click', () => doGenerate(true));
    document.getElementById('btnStopGenerate').addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));

    btnRoute.addEventListener('click', () => {
      const text = outputEl.value;
      if (!text.trim()) return;
      vscode.postMessage({ type: 'routeOutput', tool: selector.value, fields: fieldsForTool(selector.value), text });
    });

    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.hub-section').forEach(s => s.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById('section-' + tab.dataset.tab).classList.add('active');
        if (tab.dataset.tab === 'contract') vscode.postMessage({ type: 'loadContract' });
        if (tab.dataset.tab === 'analytics') vscode.postMessage({ type: 'loadAnalytics' });
        if (tab.dataset.tab === 'autopilot') vscode.postMessage({ type: 'loadOrchestrator' });
        if (tab.dataset.tab === 'graph') vscode.postMessage({ type: 'loadGraph' });
        if (tab.dataset.tab === 'prompts') vscode.postMessage({ type: 'loadPrompts' });
      });
    });

    document.querySelectorAll('[data-orchestrate]').forEach((btn) => {
      btn.addEventListener('click', () => vscode.postMessage({ type: 'orchestrate', profile: btn.dataset.orchestrate }));
    });

    document.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => vscode.postMessage({ type: 'workflow', action: btn.dataset.action }));
    });
    document.getElementById('btnPickModel').addEventListener('click', () => vscode.postMessage({ type: 'pickModel' }));
    document.getElementById('btnUnrestrictedPreset').addEventListener('click', () => vscode.postMessage({ type: 'unrestrictedPreset' }));
    document.getElementById('btnMaximumPreset').addEventListener('click', () => vscode.postMessage({ type: 'maximumPreset' }));
    document.getElementById('btnRefreshGraph').addEventListener('click', () => vscode.postMessage({ type: 'graphExport' }));
    document.getElementById('btnRefreshPrompts').addEventListener('click', () => vscode.postMessage({ type: 'loadPrompts' }));
    document.getElementById('btnRefreshAnalytics').addEventListener('click', () => vscode.postMessage({ type: 'refreshAnalyticsFile' }));

    function fillContract(c) {
      if (!c) return;
      document.getElementById('ct_goal').value = c.goal || '';
      document.getElementById('ct_conflict').value = c.conflict || '';
      document.getElementById('ct_turn').value = c.turn || '';
      document.getElementById('ct_exit').value = c.exit || '';
      document.getElementById('ct_mustInclude').value = (c.mustInclude || []).join(', ');
      document.getElementById('ct_mustNot').value = (c.mustNot || []).join(', ');
    }

    document.getElementById('btnSaveContract').addEventListener('click', () => {
      vscode.postMessage({
        type: 'saveContract',
        goal: document.getElementById('ct_goal').value,
        conflict: document.getElementById('ct_conflict').value,
        turn: document.getElementById('ct_turn').value,
        exit: document.getElementById('ct_exit').value,
        mustInclude: document.getElementById('ct_mustInclude').value,
        mustNot: document.getElementById('ct_mustNot').value,
      });
    });
    document.getElementById('btnInferContract').addEventListener('click', () => vscode.postMessage({ type: 'inferContract' }));

    window.addEventListener('message', (event) => {
      const data = event.data;
      if (data.type === 'status' || data.type === 'generated' || data.type === 'stream') {
        statusEl.textContent = data.message || (data.type === 'stream' ? 'Streaming…' : '');
        statusEl.className = data.error ? 'error' : '';
        btnGenerate.disabled = !!data.busy;
        if (data.text) outputEl.value = data.text;
      }
      if (data.type === 'contractGate') {
        document.getElementById('gateMsg').textContent = data.message || 'Contract incomplete.';
        document.getElementById('contractGate').style.display = 'block';
        btnGenerate.disabled = false;
      }
      if (data.type === 'routeLoaded') {
        document.getElementById('hubModel').textContent = (data.provider || '—') + ' / ' + (data.model || '—');
      }
      if (data.type === 'contractLoaded' || data.type === 'contractSaved') {
        document.getElementById('contractDraft').textContent = data.draft ? 'Contract for ' + data.draft : 'Open a drafts/*.md file.';
        document.getElementById('contractReady').textContent = data.ready ? '✓ Contract ready' : '✗ Contract incomplete';
        if (data.contract) fillContract(data.contract);
      }
      if (data.type === 'orchestratorLoaded' && data.progress) {
        const p = data.progress;
        document.getElementById('orch_state').textContent = p.running ? 'Running ' + (p.profile || '') + '…' : 'Idle';
        const tasks = p.lastResult?.tasks || [];
        document.getElementById('orchTaskList').innerHTML = tasks.length
          ? tasks.map(t => '<div>' + (t.status === 'ok' ? '✓' : t.status === 'error' ? '✗' : '○') + ' ' + t.label + ': ' + t.message + '</div>').join('')
          : '<div>No runs yet. Click a pipeline above.</div>';
      }
      if (data.type === 'orchestratorTask' && data.task) {
        const t = data.task;
        const el = document.getElementById('orchTaskList');
        el.innerHTML += '<div>' + (t.status === 'ok' ? '✓' : t.status === 'error' ? '✗' : '○') + ' ' + t.label + ': ' + t.message + '</div>';
      }
      if (data.type === 'orchestratorDone') {
        document.getElementById('orch_state').textContent = 'Idle — see compile/orchestrator-report.md';
      }
      if (data.type === 'graphLoaded' && data.summary) {
        const g = data.summary;
        document.getElementById('graph_count').textContent = (g.characters?.length || 0) + ' chars · ' + (g.chapters?.length || 0) + ' ch';
        document.getElementById('graphOrphans').innerHTML = (g.orphanCharacters || []).length
          ? '<strong>Orphans:</strong> ' + g.orphanCharacters.join(', ')
          : 'No orphan characters.';
        document.getElementById('graphChapters').innerHTML = (g.chapters || []).map(c =>
          '<div data-rel="' + (c.path || '') + '">' + c.name + '</div>'
        ).join('') || 'No chapters in graph.';
        document.querySelectorAll('#graphChapters [data-rel]').forEach((row) => {
          if (row.dataset.rel) row.addEventListener('click', () => vscode.postMessage({ type: 'openChapter', rel: row.dataset.rel }));
        });
      }
      if (data.type === 'promptsLoaded' && data.names) {
        document.getElementById('promptList').innerHTML = data.names.map(n =>
          '<div style="cursor:pointer;margin:4px 0" data-prompt="' + n + '">▸ ' + n + '</div>'
        ).join('');
        document.querySelectorAll('#promptList [data-prompt]').forEach((row) => {
          row.addEventListener('click', () => vscode.postMessage({ type: 'runPrompt', name: row.dataset.prompt }));
        });
      }
      if (data.type === 'analyticsLoaded' && data.snapshot) {
        const s = data.snapshot;
        document.getElementById('an_words').textContent = s.totalWords.toLocaleString();
        document.getElementById('an_progress').textContent = s.progressPct + '% of ' + s.wordTarget.toLocaleString();
        document.getElementById('an_bar').style.width = Math.min(100, s.progressPct) + '%';
        document.getElementById('an_contracts').textContent = s.contractsReady + '/' + s.draftCount;
        document.getElementById('an_chapters').textContent = String(s.draftCount);
        document.getElementById('an_streak').textContent = (s.streak ?? 0) + ' day(s)';
        document.getElementById('an_today').textContent = String(s.todayWords ?? 0);
        document.getElementById('chapterList').innerHTML = (s.chapters || []).map(c =>
          '<div data-rel="' + c.rel + '">' + c.rel.replace('drafts/', '') + ' — ' + c.words + 'w · ' + c.dialoguePct + '% dlg</div>'
        ).join('') || '<div>No drafts yet.</div>';
        document.querySelectorAll('#chapterList [data-rel]').forEach((row) => {
          row.addEventListener('click', () => vscode.postMessage({ type: 'openChapter', rel: row.dataset.rel }));
        });
      }
    });
    vscode.postMessage({ type: 'loadContract' });
    vscode.postMessage({ type: 'loadRoute' });
  </script>
</body>
</html>`;
  }
}
