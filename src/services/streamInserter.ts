import * as vscode from "vscode";
import {
  STREAM_PAD,
  streamContentStartOffset,
  streamReplaceEndOffset,
  streamReplacementText,
} from "./streamRange";

export class StreamInserter {
  private buffer = "";
  private start!: vscode.Position;
  private finished = false;

  constructor(private readonly editor: vscode.TextEditor) {}

  async begin(): Promise<void> {
    const pos = this.editor.selection.active;
    const insertOffset = this.editor.document.offsetAt(pos);
    await this.editor.edit((b) => b.insert(pos, STREAM_PAD));
    this.start = this.editor.document.positionAt(streamContentStartOffset(insertOffset));
    this.buffer = "";
    this.finished = false;
  }

  async push(chunk: string): Promise<void> {
    if (!chunk) return;
    this.buffer += chunk;
    const startOffset = this.editor.document.offsetAt(this.start);
    const end = this.editor.document.positionAt(startOffset + this.buffer.length);
    await this.editor.edit((b) => b.replace(new vscode.Range(this.start, end), this.buffer));
  }

  async finish(): Promise<string> {
    const startOffset = this.editor.document.offsetAt(this.start);
    const tail = this.editor.document.positionAt(startOffset + this.buffer.length);
    await this.editor.edit((b) => b.insert(tail, STREAM_PAD));
    this.finished = true;
    return this.buffer.trim();
  }

  async replace(text: string): Promise<void> {
    const startOffset = this.editor.document.offsetAt(this.start);
    const end = this.editor.document.positionAt(
      streamReplaceEndOffset(startOffset, this.buffer.length, this.finished),
    );
    const replacement = streamReplacementText(text, this.finished);
    await this.editor.edit((b) => b.replace(new vscode.Range(this.start, end), replacement));
    this.buffer = text;
  }
}
