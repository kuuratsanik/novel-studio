import * as vscode from "vscode";
import { TextRouter } from "./textProviders";
import { KeyManager } from "./keyManager";
import { ContinuityDiagnostics } from "./diagnostics";
import { GrammarDiagnostics } from "./grammarDiagnostics";
import { generatePacked, activeText, selection } from "../commands";
import { loadPrompt } from "./prompts";
import { isUnrestrictedOnly } from "./unrestrictedMode";
import { currentDraftRel, loadContract, contractPrompt } from "./contracts";

export const NOVEL_CHAT_ID = "novelStudio.novel";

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

export function registerNovelChatParticipant(
  context: vscode.ExtensionContext,
  deps: {
    text: TextRouter;
    keys: KeyManager;
    diagnostics: ContinuityDiagnostics;
    grammar: GrammarDiagnostics;
  },
): boolean {
  const api = chatApi();
  if (!api?.createChatParticipant) return false;

  const participant = api.createChatParticipant(NOVEL_CHAT_ID, async (request, _ctx, response, token) => {
    if (token.isCancellationRequested) return;
    const command = (request.command || "").replace(/^\//, "").toLowerCase();
    try {
      if (command === "continue") {
        if (isUnrestrictedOnly()) {
          response.markdown("_Unrestricted mode: local provider only._\n\n");
        }
        const sys = await loadPrompt("continue");
        const prompt = request.prompt.trim() || selection() || activeText().slice(-1800) || "Continue the scene.";
        const out = await generatePacked(deps.text, deps.keys, prompt, sys, undefined, "writer");
        response.markdown(out || "No continuation returned.");
        return;
      }
      if (command === "audit") {
        const { writeAuditAllReport } = await import("./auditAll");
        const summary = await writeAuditAllReport();
        await deps.diagnostics.runOnAllDrafts();
        await deps.grammar.runOnAllDrafts();
        response.markdown(
          `Audit all: ${summary.continuityFlags} continuity · ${summary.grammarFlags} grammar · ${summary.brokenLinks} broken links · ${summary.contractsReady}/${summary.chapters} contracts → \`${summary.reportPath}\``,
        );
        return;
      }
      if (command === "contract") {
        const rel = currentDraftRel();
        if (!rel) {
          response.markdown("Open a `drafts/*.md` chapter to load its scene contract.");
          return;
        }
        const loaded = await loadContract(rel);
        if (!loaded) {
          response.markdown(`No contract at \`${rel.replace(/^drafts\//, "drafts/contracts/").replace(/\.md$/, ".json")}\`. Seed one with **Novel Studio: Seed Scene Contract**.`);
          return;
        }
        response.markdown("```\n" + contractPrompt(loaded.contract) + "\n```");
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
