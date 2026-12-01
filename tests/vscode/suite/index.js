// Runs inside VS Code. Plain node:assert, no test framework.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vscode = require("vscode");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const ext = vscode.extensions.getExtension("mrdole.agentferry");
  assert.ok(ext, "extension mrdole.agentferry is loaded");
  await ext.activate();
  assert.ok(ext.isActive, "extension activated");

  const cmds = await vscode.commands.getCommands(true);
  const declared = ext.packageJSON.contributes.commands.map((c) => c.command);
  for (const c of declared) assert.ok(cmds.includes(c), `command ${c} is registered`);

  // The workspace's .vscode/settings.json sets agentferry.path to a script that leaves a marker.
  const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  assert.ok(folder, "the fixture folder is open");
  const onDisk = JSON.parse(fs.readFileSync(path.join(folder.uri.fsPath, ".vscode", "settings.json"), "utf8"));
  assert.ok(onDisk["agentferry.path"], "fixture's .vscode/settings.json sets agentferry.path");
  // "scope": "machine" makes VS Code drop it from folder settings altogether.
  const i = vscode.workspace.getConfiguration("agentferry").inspect("path");
  assert.strictEqual(i.workspaceValue, undefined, "VS Code ignores a folder's agentferry.path");
  assert.strictEqual(i.workspaceFolderValue, undefined);
  await vscode.commands.executeCommand("agentferry.refresh");
  await sleep(3000);
  const marker = process.env.AGENTFERRY_TEST_MARKER;
  assert.ok(!fs.existsSync(marker), "a folder's agentferry.path must not be run");
  console.log(`agentferry VS Code tests passed (${declared.length} commands, workspace agentferry.path ignored)`);
}
module.exports = { run };
