import * as vscode from "vscode";
import { TextRouter } from "./textProviders";
import { KeyManager } from "./keyManager";
import { ContinuityDiagnostics } from "./diagnostics";
import { ensureSceneContract } from "./autoContract";
import { currentDraftRel, contractReady, loadContract } from "./contracts";
import { generatePacked, activeText, selection } from "../commands";
import { loadPrompt } from "./prompts";
import { reviewAndApply } from "./statePatch";
import { automationSettings } from "./automation";
import { StreamInserter } from "./streamInserter";
import { auditProse } from "./continuity";

export async function runScenePipeline(
  text: TextRouter,
  keys: KeyManager,
  diagnostics?: ContinuityDiagnostics,
): Promise<string> {
  const rel = currentDraftRel();
  if (!rel) throw new Error("Open a drafts/*.md chapter first.");

  const contract = await ensureSceneContract(rel);
  if (!contractReady(contract)) {
    throw new Error("Complete the scene contract before running the pipeline.");
  }

  const deep = vscode.workspace.getConfiguration("novelStudio").get<boolean>("deepPipeline") ?? false;
  const sys = await loadPrompt("continue");
  const prompt = selection() || activeText().slice(-1800) || "Continue the scene per contract.";
  const ed = vscode.window.activeTextEditor;
  const streamOn = vscode.workspace.getConfiguration("novelStudio").get<boolean>("streamGeneration") ?? true;

  let out: string;
  let sink: StreamInserter | undefined;
  if (streamOn && ed) {
    sink = new StreamInserter(ed);
    await sink.begin();
    out = await generatePacked(text, keys, prompt, sys, (chunk) => void sink!.push(chunk), deep ? "deep" : "writer");
    out = await sink.finish();
  } else {
    out = await generatePacked(text, keys, prompt, sys, undefined, deep ? "deep" : "writer");
  }

  const streamed = out;
  if (deep) {
    const editorSys = "You are a line editor. Tighten prose, fix awkward phrasing, preserve plot and names. Output only the revised prose.";
    out = await generatePacked(text, keys, out, editorSys, undefined, "fast");

    const loaded = await loadContract(rel);
    if (loaded) {
      const flags = await auditProse(out, rel);
      if (flags.some((f) => f.severity === "warning")) {
        const fixSys = "You are a continuity editor. Fix only the flagged issues. Output only corrected prose.";
        const fixPrompt = `Issues:\n${flags.map((f) => f.message).join("\n")}\n\nProse:\n${out}`;
        out = await generatePacked(text, keys, fixPrompt, fixSys, undefined, "fast");
      }
    }

    if (sink && out.trim() && out.trim() !== streamed.trim()) {
      await sink.replace(out.trim());
    } else if (!sink && ed && out.trim()) {
      const pos = ed.selection.active;
      await ed.edit((b) => b.insert(pos, `\n\n${out.trim()}\n\n`));
    }
  } else if (!sink && ed && out.trim()) {
    const pos = ed.selection.active;
    await ed.edit((b) => b.insert(pos, `\n\n${out.trim()}\n\n`));
  }

  await reviewAndApply(out);
  const auto = automationSettings();
  if (auto.autoAuditOnSave && diagnostics) {
    await diagnostics.runOnEditor();
  }

  const flags = await diagnostics?.runOnEditor();
  const mode = deep ? "deep multi-pass" : "standard";
  return `Scene pipeline (${mode}) complete (${out.length} chars, ${flags ?? 0} continuity flag(s)).`;
}
