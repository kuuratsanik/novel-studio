import * as vscode from "vscode";
import { TextRouter } from "./textProviders";
import { KeyManager } from "./keyManager";
import { ContinuityDiagnostics } from "./diagnostics";
import { GrammarDiagnostics } from "./grammarDiagnostics";
import { continueScene, generatePacked, activeText, selection } from "../commands";
import { loadPrompt } from "./prompts";
import { isUnrestrictedOnly } from "./unrestrictedMode";
import { currentDraftRel, loadContract, contractPrompt } from "./contracts";
import {
  canInsertPaletteContinue,
  continueUserPrompt,
  formatAuditMarkdown,
  formatContinueMarkdown,
  formatContractMarkdown,
  missingContractMarkdown,
  openDraftContinueHint,
  openDraftContractHint,
} from "./novelChatLogic";

export const NOVEL_CHAT_ID = "novelStudio.novel";

export interface NovelChatDeps {
  text: TextRouter;
  keys: KeyManager;
  diagnostics: ContinuityDiagnostics;
  grammar: GrammarDiagnostics;
}

type ChatApi = {
  createChatParticipant?: (
    id: string,
    handler: (
      request: vscode.ChatRequest,
      context: vscode.ChatContext,
      response: vscode.ChatResponseStream,
      token: vscode.CancellationToken,
    ) => Thenable<unknown> | unknown,
  ) => vscode.Disposable;
};

function chatApi(): ChatApi | undefined {
  return (vscode as unknown as { chat?: ChatApi }).chat;
}

export async function runNovelContinue(deps: NovelChatDeps, requestPrompt = ""): Promise<string> {
  const sys = await loadPrompt("continue");
  const prompt = continueUserPrompt(requestPrompt, selection(), activeText());
  const out = await generatePacked(deps.text, deps.keys, prompt, sys, undefined, "writer");
  return formatContinueMarkdown(out, isUnrestrictedOnly());
}

export async function runNovelAudit(deps: NovelChatDeps): Promise<string> {
  const { writeAuditAllReport } = await import("./auditAll");
  const summary = await writeAuditAllReport();
  await deps.diagnostics.runOnAllDrafts();
  await deps.grammar.runOnAllDrafts();
  return formatAuditMarkdown(summary);
}

export async function runNovelContract(): Promise<string> {
  const rel = currentDraftRel();
  if (!rel) return openDraftContractHint();
  const loaded = await loadContract(rel);
  if (!loaded) return missingContractMarkdown(rel);
  return formatContractMarkdown(contractPrompt(loaded.contract));
}

async function showNovelMarkdown(markdown: string): Promise<void> {
  const doc = await vscode.workspace.openTextDocument({ content: markdown, language: "markdown" });
  await vscode.window.showTextDocument(doc, { preview: true });
}

export function registerNovelPaletteCommands(
  context: vscode.ExtensionContext,
  deps: NovelChatDeps,
): void {
  const wrap = (fn: () => Promise<void>) => async () => {
    try {
      await fn();
    } catch (err) {
      vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "novelStudio.novelContinue",
      wrap(async () => {
        const ed = vscode.window.activeTextEditor;
        if (canInsertPaletteContinue(ed?.document.languageId, currentDraftRel())) {
          await continueScene(deps.text, deps.keys, deps.diagnostics);
          return;
        }
        await showNovelMarkdown(await runNovelContinue(deps));
        vscode.window.showWarningMessage(openDraftContinueHint());
      }),
    ),
    vscode.commands.registerCommand(
      "novelStudio.novelAudit",
      wrap(async () => {
        const summary = await runNovelAudit(deps);
        const { openAuditAllReport } = await import("./auditAll");
        await openAuditAllReport();
        vscode.window.showInformationMessage(summary.replace(/`/g, ""));
      }),
    ),
    vscode.commands.registerCommand(
      "novelStudio.novelContract",
      wrap(async () => {
        await showNovelMarkdown(await runNovelContract());
      }),
    ),
  );
}

export function registerNovelChatParticipant(
  context: vscode.ExtensionContext,
  deps: NovelChatDeps,
): boolean {
  const api = chatApi();
  if (!api?.createChatParticipant) return false;

  const participant = api.createChatParticipant(NOVEL_CHAT_ID, async (request, _ctx, response, token) => {
    if (token.isCancellationRequested) return;
    const command = (request.command || "").replace(/^\//, "").toLowerCase();
    try {
      if (command === "continue") {
        response.markdown(await runNovelContinue(deps, request.prompt));
        return;
      }
      if (command === "audit") {
        response.markdown(await runNovelAudit(deps));
        return;
      }
      if (command === "contract") {
        response.markdown(await runNovelContract());
        return;
      }
      response.markdown(
        "Novel Studio chat. Use `/continue` to generate, `/audit` to audit all drafts, or `/contract` to show the open chapter contract.",
      );
    } catch (err) {
      response.markdown(`Novel Studio: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  context.subscriptions.push(participant);
  return true;
}
