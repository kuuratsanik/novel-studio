# Changelog

## 3.1.2 — @novel Continue inserts into the open draft

- **`@novel Continue` writes**: Command Palette `Novel Studio: @novel Continue` shares Continue Scene insertion (stream or cursor insert) when a markdown `drafts/*.md` editor is active. Chat `/continue` stays chat-native. If no draft is open, the palette still shows a markdown preview and a hint to open a chapter.
- **Continue Scene** fails before generating when no Markdown editor is open, instead of generating and then throwing.
- Unrestricted mode stays local-only. Palette Continue still works when `vscode.chat` is missing.
- README/PUBLISH install paths point at `novel-studio-3.1.2.vsix`.

## 3.1.1 — @novel palette fallbacks and 3.1 follow-up fixes

- **`@novel` palette fallbacks**: `Novel Studio: @novel Continue`, `@novel Audit`, and `@novel Contract` share the chat participant handlers when `vscode.chat` is missing. Unrestricted mode stays local-only.
- **Audiobook concat fallback**: if WAV/MP3 concat fails, the manifest and markdown keep every per-chunk file listed so narration is not reduced to chunk 1.
- **Deep pipeline replace**: streamed insertion replace covers the trailing newlines `finish()` appends, including mid-line stream starts.
- **DOCX import / seed contract**: existing scene contracts are left in place.
- **Integration restore**: demo-novel fixture restore copies to a sibling first so a failed restore cannot delete `examples/demo-novel` without a replacement.
- README/PUBLISH install paths point at `novel-studio-3.1.1.vsix`.

## 3.1.0 — January completeness

- **Chunked audiobook TTS**: chapters split into ~3500-character windows; WAV concatenated with ffmpeg or sox when present, otherwise per-chunk files listed in the manifest. Chapters are no longer truncated at 4000 characters.
- **Deep pipeline persist**: editor/continuity revisions replace the streamed insertion in the open draft.
- **Comments append** to `compile/comments.md` instead of overwrite.
- **DOCX import** splits Word Heading1 chapters into `drafts/chXX.md` with YAML `order`/`status: draft` and seeds empty contracts.
- **LoRA v2**: one JSONL row per chapter (contract goal → previous tail → chapter) plus `gold/` pairs.
- **`@novel` chat participant** with `/continue`, `/audit`, and `/contract` (local provider when unrestricted).
- **Timeline tree** in the Novel Studio activity bar with word counts; click opens the draft.
- CodeLens on chapter headings adds **Write Scene** and **Audit All**.
- README/PUBLISH install paths point at `novel-studio-3.1.0.vsix`.

## 3.0.0 — 2026–2027 Absolute Maximum Limits

### Phase 5 — Complete the local loop
- **Maximum Limits preset**: one-click local-first config (unrestricted + deep pipeline + inline completions + grammar diagnostics).
- **Deep model tier** (`novelStudio.deepModel`) for chapter mode and multi-pass scene pipeline (`deepPipeline`).
- Scene pipeline: writer → editor → continuity fix when deep mode is on.
- Story Hub modes behave distinctly: scene / chapter / beats (different model tiers and prompts).

### Intelligence at maximum
- **RAG-aware inline completions** with bible, contract, style guide, and embedding context.
- **LanguageTool wired** into grammar lint, orchestrator, and Problems panel (`grammarDiagnostics`, `languageToolLint`).
- Graph-enriched continuity: orphan character detection.
- **Manuscript Graph tab** in Studio Hub + `compile/graph-summary.md`.

### Publish & production
- **Publish pack v3**: EPUB, PDF, Typst, grammar report, analytics, cover image detection in KDP zip.
- **Real workspace archive** (`zip` excluding node_modules/.git).
- **Audiobook batch**: narrate all chapters with manifest (`compile/audiobook-manifest.json`).
- **Eval harness v2**: per-chapter contract compliance scoring.

### Analytics & orchestration
- **Session analytics**: daily words + writing streak in Analytics tab.
- **Maximum orchestrator profile**: runs full + publish + archive + eval + audiobook batch.
- **Prompts tab** in Studio Hub to browse and run `prompts/*.md`.
- Status bar shows `MAX` when Maximum Limits mode is active.
- Unifies 2.2.1–2.2.3 audit-all, grammar diagnostics, and wiki definition-vs-mention fixes.

## 2.2.3

- **Fix broken wiki-link audit**: definitions are file stems + headings only; `[[mentions]]` no longer self-register as valid targets.
- Grammar lint skips frontmatter, blank lines, quotes, and code; LanguageTool re-wired when enabled; no double LT diagnostics.
- Audit all rebuilds manuscript graph first, reuses one grammar pass, includes grammar sample in report.
- LanguageTool probe hits `/v2/languages` even when setting points at `/v2/check`.
- Demo novel fixture: longer chapter, scene contract, state.json, world lore — passes wiki/contract CI audit.
- Pure tests cover wiki definition vs broken-link detection.

## 2.2.2

- **Audit all follow-up**: progress notification, opens `compile/audit-all.md` beside the editor.
- Richer summary: warning/info split, worst chapters, orphan characters, broken wiki link sample, contract readiness per chapter.
- **Grammar diagnostics** for all drafts during Audit All (`novelStudio.grammarDiagnostics`, optional LanguageTool).
- Shortcut: `Ctrl+Alt+Shift+A` / `Cmd+Alt+Shift+A` runs Audit All.
- Integration tests assert `auditAll` / `auditContinuity` commands are registered.

## 2.2.1

- **Audit all drafts** command: continuity per chapter (correct `drafts/*.md` rel), grammar lint, broken links → `compile/audit-all.md`.
- Problems panel diagnostics published for every draft file.
- Save/full orchestrator runs the full audit-all report (not flag count only).
- `auditProse` accepts optional chapter path so orchestrator and batch audits are accurate.

## 2.2.0

- **Unrestricted-only mode** (`novelStudio.unrestrictedOnly`) blocks cloud providers; one-click preset in Autopilot tab.
- **Local TTS chain**: Piper → espeak → pico2wave with `localTtsFirst`, `localTtsEngine`, `piperModel`.
- Narration commands use local TTS before cloud when available.
- **Grammar & style lint** writes `compile/grammar-lint.md`; runs in save/full orchestrator profiles.
- **Export Typst** (`compile/manuscript.typ`) for print-ready PDF via `typst compile`.
- **Chapter timeline** quick-pick to jump between draft chapters.
- **Inline completions** from fast local model (`novelStudio.inlineCompletions`).
- Infrastructure probe adds Piper, pico2wave, and LanguageTool (`novelStudio.languageToolUrl`).
- Status bar shows `local-only` when unrestricted mode is active.

## 2.1.0

- **Orchestrator** coordinates all Novel Studio tasks across workspace + local infrastructure.
- Profiles: `startup`, `save`, `full`, `publish` — run from **Autopilot** tab or command palette.
- Auto-runs startup pipeline on workspace open; save pipeline debounced after markdown saves.
- Infrastructure probe writes `compile/infrastructure.md` (Ollama, pandoc, zip, espeak).
- Reports: `compile/orchestrator-report.md`, `.novel-studio/orchestrator-log.jsonl`.
- CI: `npm run orchestrate:ci` validates tests + demo-novel fixture.

## 2.0.0

### Phase 1 — Local intelligence loop
- Tiered model router: `novelStudio.fastModel` / `novelStudio.writerModel`
- Generation cancel (`novelStudio.cancelGeneration`) and Studio Hub Stop button
- Studio Hub streams prose tools directly into the editor
- Hybrid RAG v2: keyword + embedding re-rank with speaker boost
- JSON contract inference via Ollama when available

### Phase 2 — Continuity compiler
- Manuscript graph in `.novel-studio/graph.json` (rebuilt on save)
- Continuity quick-fix code actions (fast model rewrite)
- Graph-aware continuity flags

### Phase 3 — Agentic pipeline
- **Write Scene Pipeline** command: contract → generate → state → audit
- Multi-agent uses fast model for editor/continuity passes
- Outline sync v2 updates existing chapter beats and contracts
- Workspace `prompts/*.md` hot-loaded in prompt library

### Phase 4 — Publish-ready
- **Export PDF** via pandoc when installed
- KDP publish zip includes ISBN field, cover placeholder
- Local TTS fallback (`espeak` / `pico2wave`) for narration path

## 1.5.0

- Studio Hub **Workflow** tab: compile, HTML, EPUB, publish zip, outline sync, embeddings, snapshot, audit.
- Sidebar streams generation into the output panel; contract gate before story generation.
- Editor sync: contract and analytics refresh when you switch chapters.
- Clickable chapter rows in Analytics open the draft file.
- Model/provider footer with **Pick local model** in Studio Hub.
- Markdown index cache (invalidated on save) for faster audits and RAG.
- Incremental embedding rebuild on save (only changed files).
- Cross-chapter continuity audit, POV/tense/banned-word checks from `studio.json`.
- Character voice models injected into generation context.
- Richer EPUB/HTML: bold, italic, lists, `[[wiki]]` links.
- Real publish/KDP zip with manuscript.md, manuscript.html, manifest.
- **Export HTML Manuscript** command (`compile/manuscript.html`).

## 1.4.0

- Studio Hub **Analytics** tab with live word counts, progress bar, and per-chapter stats.
- Auto-rebuild embedding index on save (`novelStudio.autoRebuildEmbeddings`).
- EPUB themes: serif, sans, dark (`novelStudio.epubTheme`).
- Integration test scaffold via `@vscode/test-electron` (`npm run test:integration`).

## 1.3.0

- Studio Hub **Contract** tab: edit, auto-infer, and save scene contracts in the sidebar.
- Semantic RAG via Ollama `nomic-embed-text` (hybrid with keyword wiki RAG).
- **Rebuild Embedding Index** command stores vectors in `.novel-studio/embeddings.json`.
- **Export EPUB** builds a valid EPUB from drafts (`zip` required).
- **Compare Snapshot to Trunk** opens a diff editor for branch snapshots.

## 1.2.0

- Stream local generation into the editor (`novelStudio.streamGeneration`).
- Contract mustInclude/mustNot audits in continuity diagnostics.
- Wiki `[[link]]` autocomplete and hover; broken-link report command.
- Outline sync creates missing chapter drafts + contracts from beats.
- Richer eval, analytics, read-aloud QA, compile TOC, and LoRA export format.
- Pick local Ollama model command; polish prompt distinct from expand.
- Multi-agent adds continuity pass when fully automatic.

## 1.1.0

- Fully automatic mode (default): Studio Hub generates and routes output without copy/paste.
- Auto-bootstrap workspace, infer scene contracts, apply state patches, and audit on save.
- Local-first routing probes Ollama automatically; RAG retrieval wired into context packing.
- Continuity diagnostics jump to the matching prose range.

## 1.0.1

- Centralize fiction-oriented default models (Claude Sonnet 5, GPT-4.1, Qwen 2.5 32B, NovelAI Erato).
- Route NovelAI text generation through `text.novelai.net` with `llama-3-erato-v1`.
- Drop unimplemented local provider names from privacy routing.

## 1.0.0

First release.

- Multi-engine text and image generation
- Series bible, scene contracts, state machine, continuity Problems
- Craft commands, status bar, keybindings
- Compile manuscript, KDP zip, project archive
- SecretStorage keys; optional privacy mode
