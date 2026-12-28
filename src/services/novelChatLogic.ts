/** Pure @novel prompt/format helpers (no vscode). */

export const NOVEL_PALETTE_COMMANDS = [
  "novelStudio.novelContinue",
  "novelStudio.novelAudit",
  "novelStudio.novelContract",
] as const;

export function continueUserPrompt(requestPrompt: string, selected: string, active: string): string {
  return requestPrompt.trim() || selected || active.slice(-1800) || "Continue the scene.";
}

/** Same default as Novel Studio: Continue Scene (selection, then draft tail). */
export function continueScenePrompt(selected: string, active: string): string {
  return selected || active.slice(-1800) || "Open the next beat.";
}

/** Palette @novel Continue inserts only when a markdown drafts/*.md editor is active. */
export function canInsertPaletteContinue(
  languageId: string | undefined,
  draftRel: string | undefined,
): boolean {
  return languageId === "markdown" && !!draftRel && draftRel.startsWith("drafts/") && draftRel.endsWith(".md");
}

export function openDraftContinueHint(): string {
  return "Open a drafts/*.md chapter to insert the continuation. Showing a preview instead.";
}

export function continueSceneNeedsEditorHint(): string {
  return "Open a Markdown file first.";
}

export function formatContinueMarkdown(out: string, unrestricted: boolean): string {
  const prefix = unrestricted ? "_Unrestricted mode: local provider only._\n\n" : "";
  return prefix + (out || "No continuation returned.");
}

export function formatContractMarkdown(prompt: string): string {
  return "```\n" + prompt + "\n```";
}

export function formatAuditMarkdown(summary: {
  continuityFlags: number;
  grammarFlags: number;
  brokenLinks: number;
  contractsReady: number;
  chapters: number;
  reportPath: string;
}): string {
  return `Audit all: ${summary.continuityFlags} continuity · ${summary.grammarFlags} grammar · ${summary.brokenLinks} broken links · ${summary.contractsReady}/${summary.chapters} contracts → \`${summary.reportPath}\``;
}

export function missingContractMarkdown(draftRel: string): string {
  const contractRel = draftRel.replace(/^drafts\//, "drafts/contracts/").replace(/\.md$/, ".json");
  return `No contract at \`${contractRel}\`. Seed one with **Novel Studio: Seed Scene Contract**.`;
}

export function openDraftContractHint(): string {
  return "Open a `drafts/*.md` chapter to load its scene contract.";
}
