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

function load(pathSetting, opt = {}) {
  const calls = [];
  cp.execFile = (file, args, opts, cb) => {
    calls.push({ file, args });
    if (typeof opts === "function") cb = opts;
    const isPs = args && args.includes("ps");
    if (opt.throwOnPs && isPs) throw new Error("boom");
    if (cb) cb(null, isPs && opt.ps ? JSON.stringify(opt.ps) : "[]", "");
    return anything();
  };
  const settings = { eventLog: true, ...(opt.settings || {}) };
  const commands = {};
  const vscode = new Proxy({
    workspace: {
      name: "test-window",
      getConfiguration: () => ({
        get: (k, d) => (k === "path" ? pathSetting.effective ?? d : k in settings ? settings[k] : d),
        inspect: (k) => (k === "path" ? { key: "agentferry.path", ...pathSetting } : undefined),
      }),
    },
    commands: { registerCommand: (id, fn) => ((commands[id] = fn), { dispose() {} }), executeCommand: () => {} },
    window: new Proxy({ state: { focused: false }, ...(opt.window || {}) }, { get: (t, k) => (k in t ? t[k] : anything()) }),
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
  const runs = calls.filter((c) => c.file !== "sh");
  if (opt.withCommands) return { runs, commands, calls };
  return runs;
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

// ---- the event journal: what a click did, including the cases that used to end silently ----------
const fs = require("node:fs");
const os = require("node:os");

const DESK = { ID: "11111111-2222-3333-4444-555555555555", Name: "fix-login", Title: "Fix login", Where: "desk",
  Status: "idle", Dir: "/w", Project: "w", Up: "1m", Group: "" };

function withState(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentferry-ext-"));
  const old = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = dir;
  const events = () => {
    const f = path.join(dir, "agentferry", "events.jsonl");
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  };
  return Promise.resolve(fn(events)).finally(() => {
    if (old === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = old;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test("closing the session list is recorded as cancelled, with a status bar note", () =>
  withState(async (events) => {
    const notes = [];
    const { commands } = load({}, { withCommands: true, ps: [DESK], window: {
      showQuickPick: async () => undefined,
      setStatusBarMessage: (m) => { notes.push(m); return { dispose() {} }; },
    } });
    await commands["agentferry.handoff"]();
    const ev = events();
    assert.deepStrictEqual(ev.map((e) => e.event), ["start", "picker shown", "end cancelled"]);
    assert.strictEqual(ev[2].why, "list closed without a pick");
    assert.strictEqual(ev[0].window, "test-window");
    assert.ok(ev.every((e) => e.action === ev[0].action && e.src === "vscode"));
    assert.match(notes[0], /nothing moved \(list closed without a pick\)/);
  }));

test("dismissing the still-working warning is recorded and nothing is moved", () =>
  withState(async (events) => {
    const { commands, runs } = load({}, { withCommands: true, ps: [{ ...DESK, Status: "busy" }], window: {
      showQuickPick: async (items) => items.find((i) => i.s),
      showWarningMessage: async () => undefined,
    } });
    await commands["agentferry.handoff"]();
    const ev = events();
    assert.deepStrictEqual(ev.map((e) => e.event),
      ["start", "picker shown", "picked", "send to phone", "asked: still working, move anyway?", "answer", "end cancelled"]);
    assert.strictEqual(ev.at(-1).why, "busy warning dismissed");
    assert.ok(!runs.some((r) => r.args.includes("phone")), "no move was run");
  }));

test("a crash in a command is logged and shown, not swallowed", () =>
  withState(async (events) => {
    const errors = [];
    const { commands } = load({}, { withCommands: true, ps: [DESK], window: {
      showQuickPick: async () => { throw new Error("boom"); },
      showErrorMessage: async (m) => { errors.push(m); },
    } });
    await commands["agentferry.handoff"]();
    const end = events().at(-1);
    assert.strictEqual(end.event, "end crashed");
    assert.strictEqual(end.level, "error");
    assert.match(end.error, /boom/);
    assert.match(errors[0], /boom/);
  }));

test("a failing session list is recorded as failed, with the reason", () =>
  withState(async (events) => {
    const { commands } = load({}, { withCommands: true, throwOnPs: true });
    await commands["agentferry.handoff"]();
    const end = events().at(-1);
    assert.strictEqual(end.event, "end failed");
    assert.match(end.why, /boom/);
  }));

test("agentferry.eventLog off writes no journal", () =>
  withState(async (events) => {
    const { commands } = load({}, { withCommands: true, ps: [DESK], settings: { eventLog: false },
      window: { showQuickPick: async () => undefined } });
    await commands["agentferry.handoff"]();
    assert.deepStrictEqual(events(), []);
  }));
