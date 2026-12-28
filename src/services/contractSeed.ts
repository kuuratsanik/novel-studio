/** Pure seed-contract guard (no vscode). */
export function shouldWriteSeedContract(existingText: string | undefined): boolean {
  return existingText === undefined;
}
