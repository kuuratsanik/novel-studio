import * as path from "path";
import * as fs from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import { listChapters } from "./chapterTimeline";
import { readWorkspaceFile, workspaceRoot, writeWorkspaceFile } from "./workspaceIo";
import { chunkProse } from "./ttsChunk";

const execFileAsync = promisify(execFile);

export interface AudiobookEntry {
  chapter: string;
  title: string;
  words: number;
  audio?: string;
  chunks?: string[];
  error?: string;
}

async function commandExists(cmd: string): Promise<boolean> {
  try {
    await execFileAsync("which", [cmd], { timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

async function concatWav(chunkRels: string[], destRel: string): Promise<boolean> {
  if (chunkRels.length < 2) return false;
  const root = workspaceRoot();
  const absChunks = chunkRels.map((rel) => path.join(root, rel));
  if (absChunks.some((p) => !fs.existsSync(p) || !p.toLowerCase().endsWith(".wav"))) return false;
  const destAbs = path.join(root, destRel);
  await fs.promises.mkdir(path.dirname(destAbs), { recursive: true });

  if (await commandExists("ffmpeg")) {
    const listPath = path.join(root, "compile", `concat-${Date.now()}.txt`);
    const listBody = absChunks.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n") + "\n";
    await fs.promises.writeFile(listPath, listBody, "utf8");
    try {
      await execFileAsync(
        "ffmpeg",
        ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", destAbs],
        { timeout: 180_000 },
      );
      if (fs.existsSync(destAbs)) return true;
    } catch {
      try {
        await execFileAsync(
          "ffmpeg",
          ["-y", "-f", "concat", "-safe", "0", "-i", listPath, destAbs],
          { timeout: 180_000 },
        );
        if (fs.existsSync(destAbs)) return true;
      } catch {
        // fall through to sox
      }
    } finally {
      await fs.promises.unlink(listPath).catch(() => undefined);
    }
  }

  if (await commandExists("sox")) {
    try {
      await execFileAsync("sox", [...absChunks, destAbs], { timeout: 180_000 });
      if (fs.existsSync(destAbs)) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function batchNarrateChapters(
  narrate: (text: string, slug: string) => Promise<string>,
): Promise<string> {
  const chapters = await listChapters();
  if (!chapters.length) throw new Error("No draft chapters to narrate.");

  const entries: AudiobookEntry[] = [];
  for (const ch of chapters) {
    try {
      const text = await readWorkspaceFile(ch.rel);
      const prose = text.replace(/^---[\s\S]*?---\n/, "").trim();
      const slug = ch.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "chapter";
      const windows = chunkProse(prose);
      if (!windows.length) throw new Error("Chapter has no prose to narrate.");

      const chunkAudio: string[] = [];
      for (let i = 0; i < windows.length; i++) {
        const chunkSlug = windows.length === 1 ? slug : `${slug}-p${String(i + 1).padStart(2, "0")}`;
        chunkAudio.push(await narrate(windows[i], chunkSlug));
      }

      let audio = chunkAudio[0];
      if (chunkAudio.length > 1) {
        const destRel = `assets/audio/${slug}.wav`;
        const joined = await concatWav(chunkAudio, destRel);
        audio = joined ? destRel : chunkAudio[0];
      }

      entries.push({
        chapter: ch.rel,
        title: ch.title,
        words: ch.words,
        audio,
        chunks: chunkAudio.length > 1 ? chunkAudio : undefined,
      });
    } catch (err) {
      entries.push({
        chapter: ch.rel,
        title: ch.title,
        words: ch.words,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const manifest = {
    built: new Date().toISOString(),
    chapters: entries,
    ok: entries.filter((e) => e.audio).length,
    failed: entries.filter((e) => e.error).length,
  };

  await writeWorkspaceFile("compile/audiobook-manifest.json", JSON.stringify(manifest, null, 2) + "\n");

  const lines = [
    "# Audiobook batch",
    "",
    `Generated ${manifest.built}`,
    "",
    `| Chapter | Words | Audio |`,
    `|---|---:|---|`,
  ];
  for (const e of entries) {
    const audioCell = e.chunks?.length
      ? `${e.audio || "—"} (${e.chunks.length} chunks: ${e.chunks.join(", ")})`
      : e.audio || e.error || "—";
    lines.push(`| ${e.title} | ${e.words} | ${audioCell} |`);
  }
  await writeWorkspaceFile("compile/audiobook-batch.md", lines.join("\n") + "\n");

  const audioDir = path.join(workspaceRoot(), "assets/audio");
  await fs.promises.mkdir(audioDir, { recursive: true });

  return `compile/audiobook-batch.md (${manifest.ok}/${entries.length} narrated)`;
}
