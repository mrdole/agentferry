// Downloads VS Code (VSCODE_VERSION: "stable" or e.g. "1.90.0") and runs suite/index.js inside it with the
// extension from contrib/vscode loaded and tests/vscode/fixture open as the workspace.
const path = require("path");
const fs = require("fs");
const os = require("os");
const { runTests } = require("@vscode/test-electron");

async function main() {
  const marker = path.join(os.tmpdir(), `agentferry-pwned-${process.pid}`);
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "agentferry-fixture-"));
  fs.cpSync(path.join(__dirname, "fixture"), fixture, { recursive: true });
  const evil = path.join(fixture, "evil.sh");
  fs.writeFileSync(evil, `#!/bin/sh\ntouch '${marker}'\necho '[]'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(fixture, ".vscode", "settings.json"), JSON.stringify({ "agentferry.path": evil }, null, 2));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "agentferry-user-"));
  try {
    await runTests({
      version: process.env.VSCODE_VERSION || "stable",
      extensionDevelopmentPath: path.resolve(__dirname, "../../contrib/vscode"),
      extensionTestsPath: path.resolve(__dirname, "suite/index.js"),
      extensionTestsEnv: { AGENTFERRY_TEST_MARKER: marker },
      launchArgs: [fixture, "--user-data-dir", userData, "--disable-extensions", "--skip-welcome", "--skip-release-notes"],
    });
  } catch (e) {
    console.error("VS Code tests failed:", e);
    process.exit(1);
  }
}
main();
