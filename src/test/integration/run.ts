import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { runTests } from "@vscode/test-electron";

function restoreDemoNovel(snapshot: string, demoNovel: string): void {
  fs.rmSync(demoNovel, { recursive: true, force: true });
  fs.cpSync(snapshot, demoNovel, { recursive: true });
}

async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, "../../..");
  const extensionTestsPath = path.resolve(__dirname, "./suite/index");
  const demoNovel = path.join(extensionDevelopmentPath, "examples", "demo-novel");
  if (!fs.existsSync(path.join(demoNovel, "drafts", "ch01.md"))) {
    throw new Error(`demo-novel fixture missing: ${demoNovel}`);
  }

  // Opening the fixture lets activation seed prompts/beats/compile/. Snapshot first
  // so generated files never stay in the repo, including when the suite fails.
  const snapshotRoot = fs.mkdtempSync(path.join(os.tmpdir(), "novel-studio-demo-"));
  const snapshot = path.join(snapshotRoot, "demo-novel");
  fs.cpSync(demoNovel, snapshot, { recursive: true });

  try {
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [demoNovel, "--disable-extensions", "--disable-workspace-trust"],
    });
  } finally {
    restoreDemoNovel(snapshot, demoNovel);
    fs.rmSync(snapshotRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
