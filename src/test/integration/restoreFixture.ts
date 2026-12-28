import * as fs from "fs";
import * as path from "path";

/**
 * Replace dest with a copy of snapshot. Copy to a sibling first so a failed
 * restore cannot delete dest without a replacement.
 */
export function restoreDirectorySafe(snapshot: string, dest: string): void {
  if (!fs.existsSync(snapshot)) {
    throw new Error(`snapshot missing: ${snapshot}`);
  }
  const parent = path.dirname(dest);
  const base = path.basename(dest);
  const stamp = `${process.pid}-${Date.now()}`;
  const staging = path.join(parent, `.${base}.restore-${stamp}`);
  const backup = path.join(parent, `.${base}.backup-${stamp}`);

  fs.cpSync(snapshot, staging, { recursive: true });
  try {
    if (fs.existsSync(dest)) {
      fs.renameSync(dest, backup);
    }
    fs.renameSync(staging, dest);
  } catch (err) {
    if (!fs.existsSync(dest) && fs.existsSync(backup)) {
      fs.renameSync(backup, dest);
    }
    throw err;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
    if (fs.existsSync(dest)) {
      fs.rmSync(backup, { recursive: true, force: true });
    }
  }
}
