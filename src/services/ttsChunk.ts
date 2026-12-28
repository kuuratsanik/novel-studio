/** Pure TTS chunker (no vscode). */

export const TTS_CHUNK_CHARS = 3500;

/**
 * Split prose into windows of about `maxChars` without dropping remainder.
 * Prefers paragraph, then sentence, then word boundaries.
 */
export function chunkProse(text: string, maxChars = TTS_CHUNK_CHARS): string[] {
  const src = text.replace(/\r\n/g, "\n").trim();
  if (!src) return [];
  if (src.length <= maxChars) return [src];

  const chunks: string[] = [];
  let rest = src;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    let cut = bestCut(window, maxChars);
    if (cut <= 0) cut = maxChars;
    const piece = rest.slice(0, cut).trim();
    if (piece) chunks.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function bestCut(window: string, maxChars: number): number {
  const min = Math.floor(maxChars * 0.4);
  const para = window.lastIndexOf("\n\n");
  if (para >= min) return para + 2;
  const sentence = Math.max(
    window.lastIndexOf(". "),
    window.lastIndexOf("! "),
    window.lastIndexOf("? "),
    window.lastIndexOf(".\n"),
    window.lastIndexOf("!\n"),
    window.lastIndexOf("?\n"),
  );
  if (sentence >= min) return sentence + 1;
  const nl = window.lastIndexOf("\n");
  if (nl >= min) return nl + 1;
  const sp = window.lastIndexOf(" ");
  if (sp >= min) return sp + 1;
  return maxChars;
}
