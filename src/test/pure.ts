import { wordDiff } from "../services/diffUtil";
import { DEFAULT_TEXT_MODELS, resolveModelForTask, resolveTextModel } from "../services/modelDefaults";
import { parseJsonLoose } from "../services/jsonUtil";
import { auditContract } from "../services/contractAudit";
import { cosineSimilarity, filterWordHits, overlapScore, wordCount } from "../services/proseStats";
import { draftSortKey, parseFrontmatter } from "../services/frontmatter";
import { epubCss } from "../services/epubThemes";
import { markdownToHtmlBlocks } from "../services/markdownHtml";
import { voicePromptForSpeakers } from "../services/voicePrompt";
import { findBrokenWikiLinksInFiles, wikiDefinitionsFromFiles } from "../services/wikiUtil";
import { splitDocxByHeadings, chapterDraftMarkdown } from "../services/docxHeadings";
import { buildLoraPairs } from "../services/loraPairs";
import { chunkProse, TTS_CHUNK_CHARS } from "../services/ttsChunk";
import { audiobookAudioCell, chapterAudioFields } from "../services/audiobookManifest";
import {
  canInsertPaletteContinue,
  continueSceneNeedsEditorHint,
  continueScenePrompt,
  continueUserPrompt,
  formatAuditMarkdown,
  formatContinueMarkdown,
  formatContractMarkdown,
  missingContractMarkdown,
  NOVEL_PALETTE_COMMANDS,
  openDraftContinueHint,
} from "../services/novelChatLogic";
import { shouldWriteSeedContract } from "../services/contractSeed";
import {
  streamContentStartOffset,
  streamReplaceEndOffset,
  streamReplacementText,
} from "../services/streamRange";
import { restoreDirectorySafe } from "./integration/restoreFixture";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

export function runPureTests(): void {
  const hunks = wordDiff("a b", "a c");
  assert(hunks.some((h) => h.kind === "del" && h.text === "b"), "diff del");

  assert(resolveTextModel("anthropic", "auto") === DEFAULT_TEXT_MODELS.anthropic, "anthropic default");
  assert(resolveTextModel("openai", "gpt-custom") === "gpt-custom", "explicit model");

  const flags = auditContract("hello forbidden word", {
    goal: "g",
    conflict: "c",
    turn: "t",
    exit: "e",
    mustInclude: ["hello"],
    mustNot: ["forbidden"],
  });
  assert(flags.some((f) => f.message.includes("mustNot")), "mustNot flag");
  assert(!flags.some((f) => f.message.includes("mustInclude missing")), "mustInclude ok");

  assert(filterWordHits("suddenly she realized", ["suddenly"]).includes("suddenly"), "filter word");
  assert(wordCount("one two three") === 3, "word count");
  assert(overlapScore("the quick brown fox", "the quick red fox") > 0.3, "overlap");

  const { meta } = parseFrontmatter("---\norder: 3\n---\n\n# Hi");
  assert(meta.order === "3", "frontmatter");
  assert(draftSortKey("drafts/ch10.md", "---\norder: 2\n---\n") < draftSortKey("drafts/ch11.md", ""), "sort key");
  assert(cosineSimilarity([1, 0], [1, 0]) === 1, "cosine identical");
  assert(epubCss("serif").includes("Georgia"), "epub serif theme");
  assert(epubCss("dark").includes("#121212"), "epub dark theme");

  const html = markdownToHtmlBlocks("## Title\n\n**bold** and *italic* with [[Hero|the hero]].", new Set(["hero"]));
  assert(html.includes("<strong>bold</strong>"), "md bold");
  assert(html.includes("<em>italic</em>"), "md italic");
  assert(html.includes("wiki-link"), "wiki span");

  const voice = voicePromptForSpeakers(["Rowan"], [{ name: "Rowan", lines: 5, avgLen: 12, top: ["aye"], sample: "hi" }]);
  assert(voice.includes("Rowan"), "voice prompt");

  assert(resolveModelForTask("ollama", "fast", "fast-m", "writer-m") === "fast-m", "fast tier");
  assert(resolveModelForTask("ollama", "writer", "fast-m", "writer-m") === "writer-m", "writer tier");
  assert(resolveModelForTask("ollama", "deep", "fast-m", "writer-m", "deep-m") === "deep-m", "deep tier");

  const parsed = parseJsonLoose<{ goal: string }>('{"goal":"test"}');
  assert(parsed?.goal === "test", "json loose");

  const wikiFiles = [
    { rel: "codex/characters.md", text: "# Characters\n\n## Iskra\n\nDock runner.\n" },
    { rel: "drafts/ch01.md", text: "[[Iskra]] met [[Ghost]] at the pier.\n" },
  ];
  const defined = wikiDefinitionsFromFiles(wikiFiles);
  assert(defined.has("iskra"), "heading defines Iskra");
  assert(!defined.has("ghost"), "mention alone does not define Ghost");
  const broken = findBrokenWikiLinksInFiles(wikiFiles);
  assert(broken.some((b) => b.link === "Ghost"), "Ghost is broken");
  assert(!broken.some((b) => b.link === "Iskra"), "Iskra is defined");

  const xml = [
    `<w:document><w:body>`,
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Harbor</w:t></w:r></w:p>`,
    `<w:p><w:r><w:t>Iskra waited on the dock.</w:t></w:r></w:p>`,
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Warehouse</w:t></w:r></w:p>`,
    `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Night</w:t></w:r></w:p>`,
    `<w:p><w:r><w:t>The packet was gone.</w:t></w:r></w:p>`,
    `</w:body></w:document>`,
  ].join("");
  const chapters = splitDocxByHeadings(xml);
  assert(chapters.length === 2, "docx two Heading1 chapters");
  assert(chapters[0].title === "Harbor", "docx first title");
  assert(chapters[0].body.includes("Iskra waited"), "docx first body");
  assert(chapters[1].title === "Warehouse", "docx second title");
  assert(chapters[1].body.includes("## Night"), "docx heading2 becomes markdown");
  const draft = chapterDraftMarkdown(1, chapters[0].title, chapters[0].body);
  assert(draft.includes("order: 1"), "docx frontmatter order");
  assert(draft.includes("status: draft"), "docx frontmatter status");

  const pairs = buildLoraPairs(
    [
      { rel: "drafts/ch01.md", text: "---\norder: 1\n---\n\nFirst chapter tail sentence.", goal: "Deliver the packet" },
      { rel: "drafts/ch02.md", text: "---\norder: 2\n---\n\nSecond chapter continues.", goal: "Find the warehouse" },
    ],
    [{ rel: "gold/scene.md", text: "Gold finished scene.", goal: "Keep the gold voice" }],
  );
  assert(pairs.length === 3, "lora draft + gold pairs");
  assert(pairs[0].instruction === "Deliver the packet", "lora ch1 instruction");
  assert(pairs[0].input === "", "lora ch1 empty input");
  assert(pairs[0].output.includes("First chapter"), "lora ch1 output");
  assert(pairs[1].instruction === "Find the warehouse", "lora ch2 instruction");
  assert(pairs[1].input.includes("First chapter"), "lora ch2 previous tail");
  assert(pairs[1].output.includes("Second chapter"), "lora ch2 output");
  assert(pairs[2].output.includes("Gold finished"), "lora gold pair");

  const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ${"word ".repeat(40)}ends.`).join("\n\n");
  assert(long.length > 4000, "fixture longer than old 4000 truncate");
  const chunks = chunkProse(long, TTS_CHUNK_CHARS);
  assert(chunks.length > 1, "tts splits long prose");
  assert(chunks.every((c) => c.length <= TTS_CHUNK_CHARS), "tts windows stay near 3500");
  assert(chunks.join(" ").replace(/\s+/g, " ").includes("Paragraph 39"), "tts keeps remainder");
  const rebuilt = chunks.join("\n\n");
  assert(rebuilt.includes("Paragraph 0") && rebuilt.includes("Paragraph 39"), "tts no dropped paragraphs");

  assert(NOVEL_PALETTE_COMMANDS.includes("novelStudio.novelContinue"), "palette continue id");
  assert(NOVEL_PALETTE_COMMANDS.includes("novelStudio.novelAudit"), "palette audit id");
  assert(NOVEL_PALETTE_COMMANDS.includes("novelStudio.novelContract"), "palette contract id");
  assert(continueUserPrompt("  more  ", "sel", "active") === "more", "chat prompt wins");
  assert(continueUserPrompt("", "sel", "active") === "sel", "selection fallback");
  assert(continueUserPrompt("", "", "abcdefghij").endsWith("abcdefghij"), "active tail fallback");
  assert(continueUserPrompt("", "", "") === "Continue the scene.", "default continue prompt");
  assert(continueScenePrompt("sel", "active") === "sel", "continue-scene selection wins");
  assert(continueScenePrompt("", "abcdefghij").endsWith("abcdefghij"), "continue-scene active tail");
  assert(continueScenePrompt("", "") === "Open the next beat.", "continue-scene default prompt");
  assert(canInsertPaletteContinue("markdown", "drafts/ch01.md") === true, "palette continue inserts into draft");
  assert(canInsertPaletteContinue("markdown", undefined) === false, "palette continue needs open draft");
  assert(canInsertPaletteContinue("plaintext", "drafts/ch01.md") === false, "palette continue needs markdown");
  assert(canInsertPaletteContinue("markdown", "codex/characters.md") === false, "palette continue skips non-draft markdown");
  assert(openDraftContinueHint().includes("drafts/*.md"), "palette continue missing-draft hint");
  assert(continueSceneNeedsEditorHint().includes("Markdown"), "continue scene missing-editor hint");
  assert(formatContinueMarkdown("Hello.", true).includes("Unrestricted mode"), "unrestricted continue note");
  assert(formatContinueMarkdown("", false) === "No continuation returned.", "empty continue");
  assert(formatContractMarkdown("Goal: x").includes("Goal: x"), "contract markdown");
  assert(
    formatAuditMarkdown({
      continuityFlags: 1,
      grammarFlags: 2,
      brokenLinks: 0,
      contractsReady: 1,
      chapters: 1,
      reportPath: "compile/audit-all.md",
    }).includes("compile/audit-all.md"),
    "audit markdown path",
  );
  assert(missingContractMarkdown("drafts/ch01.md").includes("drafts/contracts/ch01.json"), "missing contract path");

  const concatFail = chapterAudioFields(["a-p01.wav", "a-p02.wav"], undefined);
  assert(concatFail.audio === "a-p01.wav", "concat fail keeps first playable file");
  assert(concatFail.chunks?.length === 2, "concat fail lists every chunk");
  assert(audiobookAudioCell(concatFail).includes("a-p02.wav"), "concat fail markdown lists later chunks");
  const concatOk = chapterAudioFields(["a-p01.wav", "a-p02.wav"], "a.wav");
  assert(concatOk.audio === "a.wav" && concatOk.chunks?.length === 2, "concat success keeps chunks");

  assert(shouldWriteSeedContract(undefined) === true, "seed writes missing contract");
  assert(shouldWriteSeedContract('{"goal":"keep"}') === false, "seed does not clobber existing contract");

  assert(streamContentStartOffset(10) === 12, "stream start after pad");
  assert(streamReplaceEndOffset(12, 5, false) === 17, "replace before finish covers buffer");
  assert(streamReplaceEndOffset(12, 5, true) === 19, "replace after finish covers trailing pad");
  assert(streamReplacementText("revised", true) === "revised\n\n", "replacement keeps trailing pad");

  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "novel-studio-restore-"));
  const snap = path.join(fixtureRoot, "snap");
  const dest = path.join(fixtureRoot, "demo-novel");
  fs.mkdirSync(snap);
  fs.writeFileSync(path.join(snap, "keep.txt"), "ok");
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(dest, "old.txt"), "old");
  restoreDirectorySafe(snap, dest);
  assert(fs.existsSync(path.join(dest, "keep.txt")), "safe restore copies snapshot");
  assert(!fs.existsSync(path.join(dest, "old.txt")), "safe restore replaces dest");
  let restoreFailed = false;
  try {
    restoreDirectorySafe(path.join(fixtureRoot, "missing-snap"), dest);
  } catch {
    restoreFailed = true;
  }
  assert(restoreFailed, "missing snapshot throws");
  assert(fs.existsSync(path.join(dest, "keep.txt")), "failed restore leaves dest intact");
  fs.rmSync(fixtureRoot, { recursive: true, force: true });
}

if (require.main === module) {
  runPureTests();
  console.log("pure tests passed");
}
