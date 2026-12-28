/** Pure stream insertion offsets (no vscode). */

export const STREAM_PAD = "\n\n";

export function streamContentStartOffset(insertOffset: number): number {
  return insertOffset + STREAM_PAD.length;
}

export function streamReplaceEndOffset(startOffset: number, bufferLength: number, finished: boolean): number {
  return startOffset + bufferLength + (finished ? STREAM_PAD.length : 0);
}

export function streamReplacementText(text: string, finished: boolean): string {
  return finished ? `${text}${STREAM_PAD}` : text;
}
