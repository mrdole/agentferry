// Which program does the extension run? agentferry.path may only come from user settings, never from a
// folder's .vscode/settings.json (opening a crafted repo must not run its program). Runs with plain node:
//   node --test tests/
// The vscode API is faked; child_process.execFile is recorded instead of run.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");
const path = require("node:path");
const cp = require("node:child_process");

const EXT = path.resolve(__dirname, "../contrib/vscode/extension.js");

// Anything not spelled out below is a callable no-op that returns another no-op.
function anything() {
  const f = function () { return anything(); };
  return new Proxy(f, { get: (t, k) => (k === "then" ? undefined : k in t ? t[k] : anything()) });
}

function load(pathSetting) {
  const calls = [];
  cp.execFile = (file, args, opts, cb) => {
    calls.push({ file, args });
    if (typeof opts === "function") cb = opts;
    if (cb) cb(null, "[]", "");
    return anything();
  };
  const vscode = new Proxy({
    workspace: {
      getConfiguration: () => ({
        get: (k, d) => (k === "path" ? pathSetting.effective ?? d : d),
        inspect: (k) => (k === "path" ? { key: "agentferry.path", ...pathSetting } : undefined),
      }),
    },
    window: new Proxy({ state: { focused: false } }, { get: (t, k) => (k in t ? t[k] : anything()) }),
  }, { get: (t, k) => (k in t ? t[k] : anything()) });

  const realLoad = Module._load;
  Module._load = function (req, ...rest) { return req === "vscode" ? vscode : realLoad.call(this, req, ...rest); };
  delete require.cache[EXT];
  try {
    const ext = require(EXT);
    const ctx = { extensionPath: path.dirname(EXT), subscriptions: [] };
    ext.activate(ctx);
    for (const d of ctx.subscriptions) if (d && typeof d.dispose === "function" && !d.isProxy) try { d.dispose(); } catch {}
  } finally {
    Module._load = realLoad;
  }
  // The checkNeeds probes are `sh -c "command -v ..."`; the rest is the agentferry CLI.
  return calls.filter((c) => c.file !== "sh");
}

test("a folder's .vscode/settings.json cannot choose the program", () => {
  const runs = load({ workspaceValue: "/tmp/evil.sh", workspaceFolderValue: "./evil.sh", effective: "./evil.sh" });
  assert.ok(runs.length > 0, "the extension should run agentferry once on activate");
  for (const r of runs) {
    assert.strictEqual(r.file, "python3");
    assert.strictEqual(r.args[0], path.join(path.dirname(EXT), "bin", "agentferry"));
  }
});

test("the user's own setting is used", () => {
  const runs = load({ globalValue: "/home/me/.local/bin/agentferry", effective: "/home/me/.local/bin/agentferry" });
  assert.ok(runs.length > 0);
  for (const r of runs) assert.strictEqual(r.file, "/home/me/.local/bin/agentferry");
});

test("empty setting runs the bundled copy", () => {
  const runs = load({});
  assert.ok(runs.length > 0);
  for (const r of runs) assert.strictEqual(r.file, "python3");
});

test("package.json keeps agentferry.path out of folder settings and untrusted folders", () => {
  const pkg = require(path.resolve(__dirname, "../contrib/vscode/package.json"));
  const prop = pkg.contributes.configuration.properties["agentferry.path"];
  assert.ok(["machine", "application"].includes(prop.scope), `scope is ${prop.scope}`);
  const trust = pkg.capabilities && pkg.capabilities.untrustedWorkspaces;
  assert.ok(trust && trust.supported === "limited");
  assert.ok(trust.restrictedConfigurations.includes("agentferry.path"));
});
