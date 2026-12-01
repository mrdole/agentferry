// Runs inside VS Code. Plain node:assert, no test framework.
const assert = require("assert");
const fs = require("fs");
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
  const i = vscode.workspace.getConfiguration("agentferry").inspect("path");
  assert.ok(i.workspaceValue, "fixture sets agentferry.path at workspace level");
  await vscode.commands.executeCommand("agentferry.refresh");
  await sleep(3000);
  const marker = process.env.AGENTFERRY_TEST_MARKER;
  assert.ok(!fs.existsSync(marker), "a folder's agentferry.path must not be run");
  console.log(`agentferry VS Code tests passed (${declared.length} commands, workspace agentferry.path ignored)`);
}
module.exports = { run };
