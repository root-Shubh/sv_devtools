// Starts a real VS Code with this extension and runs e2e/suite.js inside it.
// Set VSCODE_PATH to use an installed VS Code; otherwise a copy is downloaded.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { runTests } = require("@vscode/test-electron");

async function main() {
  // VS Code puts a socket inside the profile, and macOS temp paths are too long for one.
  const base = process.platform === "darwin" ? "/tmp" : os.tmpdir();
  const profile = fs.mkdtempSync(path.join(base, "dt-"));
  delete process.env.ELECTRON_RUN_AS_NODE; // set in VS Code terminals; it would start Code as plain Node
  try {
    await runTests({
      vscodeExecutablePath: process.env.VSCODE_PATH || undefined,
      extensionDevelopmentPath: path.join(__dirname, ".."),
      extensionTestsPath: path.join(__dirname, "suite.js"),
      launchArgs: [
        "--disable-extensions",
        "--disable-workspace-trust",
        `--user-data-dir=${path.join(profile, "user")}`,
        `--extensions-dir=${path.join(profile, "extensions")}`
      ]
    });
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
