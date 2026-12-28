/** Pure audiobook manifest fields (no vscode). */

export interface ChapterAudioFields {
  audio?: string;
  chunks?: string[];
}

/** Keep every chunk listed when concat fails so narration is not reduced to chunk 1. */
export function chapterAudioFields(
  chunkAudio: string[],
  concatenatedRel: string | undefined,
): ChapterAudioFields {
  if (!chunkAudio.length) return {};
  if (chunkAudio.length === 1) return { audio: chunkAudio[0] };
  if (concatenatedRel) return { audio: concatenatedRel, chunks: [...chunkAudio] };
  return { audio: chunkAudio[0], chunks: [...chunkAudio] };
}

export function audiobookAudioCell(entry: {
  audio?: string;
  chunks?: string[];
  error?: string;
}): string {
  if (entry.chunks?.length) {
    return `${entry.audio || "—"} (${entry.chunks.length} chunks: ${entry.chunks.join(", ")})`;
  }
  return entry.audio || entry.error || "—";
}

export function audiobookOkCount(entries: { audio?: string; chunks?: string[] }[]): number {
  return entries.filter((e) => e.audio || (e.chunks && e.chunks.length)).length;
}
