// agentferry for VS Code: move Claude Code sessions between VS Code (local), the phone (Remote Control) and the cloud.
// All the moving is done by the bundled agentferry CLI (bin/agentferry, bin/agentferry-handoff); this file is buttons, a list and lights.
// Not affiliated with Anthropic.
const vscode = require("vscode");
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

// log: VS Code's LogOutputChannel (View -> Output -> agentferry; level via "Developer: Set Log Level";
// also saved in the window's logs folder). The event journal (below) is the same story across windows.
let log, tree, view, status, extVersion = "?";
let phone = []; // phone sessions from the last refresh

const cfg = (k, d) => vscode.workspace.getConfiguration("agentferry").get(k, d);

// agentferry.path names a program to run, so it only counts from user settings (package.json also marks it
// "scope": "machine" and restricted in untrusted folders). A folder's .vscode/settings.json can't pick it.
function customPath() {
  const i = vscode.workspace.getConfiguration("agentferry").inspect("path");
  const v = i && i.globalValue;
  return typeof v === "string" ? v.trim() : "";
}
const nameOf = (s) => s.Title || s.Name;

let extDir = "";

// ---- event journal and action tracking ----------------------------------------------------------
// Every click is an "action" with an id; each step goes to the log and, as one JSON line, to
// $XDG_STATE_HOME/agentferry/events.jsonl, shared by all windows and the CLI (`agentferry events -f`).
// Ids, names and outcomes only: never message text.
const JOURNAL_MAX = 1 << 20;
const stateDir = () => path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local/state"), "agentferry");
const journalPath = () => path.join(stateDir(), "events.jsonl");
const windowName = () => vscode.workspace.name || "(no folder)";

function journal(fields) {
  if (!cfg("eventLog", true)) return;
  try {
    fs.mkdirSync(stateDir(), { recursive: true });
    const f = journalPath();
    try {
      if (fs.statSync(f).size > JOURNAL_MAX) fs.renameSync(f, `${f}.1`);
    } catch {}
    const ev = { ts: new Date().toISOString(), src: "vscode", window: windowName(), pid: process.pid, ...fields };
    fs.appendFileSync(f, JSON.stringify(ev) + "\n");
  } catch (e) {
    log.debug(`event journal not written: ${e.message}`);
  }
}

const show = (d) =>
  Object.entries(d)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => ` ${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join("");

let seq = 0;
// outcome: moved | partial | failed | cancelled | nothing | crashed | done
function startAction(cmd, detail = {}) {
  const id = `${process.pid.toString(36)}.${(++seq).toString(36)}`;
  const t0 = Date.now();
  let ended = false;
  const a = {
    id,
    step(event, d = {}, level = "info") {
      log[level](`[${id}] ${cmd}: ${event}${show(d)}`);
      journal({ action: id, cmd, event, ...(level === "info" ? {} : { level }), ...d });
    },
    end(outcome, d = {}) {
      if (ended) return;
      ended = true;
      const level = outcome === "failed" || outcome === "crashed" ? "error" : outcome === "partial" ? "warn" : "info";
      a.step(`end ${outcome}`, { ms: Date.now() - t0, ...d }, level);
      if (outcome === "cancelled" || outcome === "nothing")
        vscode.window.setStatusBarMessage(`$(circle-slash) agentferry: nothing moved (${d.why || outcome})`, 8000);
    },
  };
  a.step("start", detail);
  return a;
}

// Wrap a command: an unexpected exception is logged with its stack and shown, never swallowed.
function guarded(cmd, fn) {
  return async (...args) => {
    const a = startAction(cmd, { from: args[0] && args[0].s ? "where-list" : args.length ? "menu" : "palette" });
    try {
      await fn(a, ...args);
      a.end("done"); // no-op when fn already recorded how it ended
    } catch (e) {
      log.error(`[${a.id}] ${cmd} crashed: ${(e && e.stack) || e}`);
      a.end("crashed", { error: String((e && e.message) || e) });
      const b = await vscode.window.showErrorMessage(`agentferry ${cmd}: ${(e && e.message) || e}`, "Show log");
      if (b) log.show(true);
    }
  };
}

// The bundled agentferry (bin/agentferry next to this file) unless agentferry.path names another one.
function agentferry(args) {
  const custom = customPath();
  const env = { ...process.env, PATH: `${process.env.PATH || ""}:${path.join(os.homedir(), ".local/bin")}` };
  const [file, argv] = custom ? [custom, args] : ["python3", [path.join(extDir, "bin", "agentferry"), ...args]];
  const t0 = Date.now();
  return new Promise((resolve) => {
    execFile(file, argv, { env, timeout: 360_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      const why = err && (err.killed ? "timed out" : typeof err.code === "string" ? err.code : "");
      const ms = Date.now() - t0;
      (code ? log.warn : log.trace).call(log, `exec ${file === "python3" ? "agentferry" : file} ${args.join(" ")} -> ${code}${why ? ` (${why})` : ""} in ${ms} ms`);
      if (stderr && stderr.trim()) log.debug(`stderr: ${stderr.trim()}`);
      resolve({ code, text: `${stdout}${stderr}`.trim(), err, ms, why });
    });
  });
}

// What agentferry needs on the machine. Checked once at startup; a missing one gets one warning.
function checkNeeds() {
  if (process.platform !== "linux") {
    vscode.window.showWarningMessage("agentferry works on Linux only (it uses tmux and Claude Code's local session files).");
    return;
  }
  const env = { ...process.env, PATH: `${process.env.PATH || ""}:${path.join(os.homedir(), ".local/bin")}` };
  const missing = [];
  let left = 4;
  for (const tool of ["python3", "tmux", "jq", "claude"])
    execFile("sh", ["-c", `command -v ${tool}`], { env }, (err) => {
      if (err) missing.push(tool);
      if (--left === 0 && missing.length) {
        log.warn(`missing on PATH: ${missing.join(", ")}`);
        journal({ cmd: "startup", event: "missing tools", level: "warn", missing });
        vscode.window.showWarningMessage(`agentferry needs ${missing.join(", ")} on PATH for moving sessions.`);
      }
    });
}

async function sessions() {
  const ps = await agentferry(["ps", "--format", "json"]);
  if (ps.code !== 0) {
    const why = ps.err && ps.err.code === "ENOENT" ? `${customPath() || "python3"} not found` : ps.text;
    throw new Error(`agentferry ps failed: ${why}`);
  }
  return JSON.parse(ps.text);
}

// ---- Claude tabs in this window -------------------------------------------------------------
function claudeTabs() {
  const tabs = [];
  for (const g of vscode.window.tabGroups.all)
    for (const t of g.tabs)
      if (t.input instanceof vscode.TabInputWebview && /claudeVSCodePanel/.test(t.input.viewType)) tabs.push(t);
  return tabs;
}

function activeTabLabel() {
  const t = vscode.window.tabGroups.activeTabGroup.activeTab;
  return t && t.input instanceof vscode.TabInputWebview ? t.label : "";
}

// Close this window's Claude tab(s) showing the conversation. Only by exact title, and only when the
// title is unique among the live sessions, so another conversation's tab is never closed.
async function closeTabsFor(s, all) {
  if (!s.Title || all.filter((x) => x.Title === s.Title).length > 1) return 0;
  const tabs = claudeTabs().filter((t) => t.label === s.Title);
  if (tabs.length) await vscode.window.tabGroups.close(tabs, true);
  return tabs.length;
}

// ---- the On the phone list, badge and status bar ---------------------------------------------
const LIGHT = {
  idle: ["circle-filled", "charts.green", "idle"],
  busy: ["circle-filled", "charts.yellow", "working"],
  cloud: ["cloud", "charts.blue", "in the cloud"],
};

// Sections of the Where view. Local = this window's VS Code tabs (other windows' tabs are under
// "Local, other windows", collapsed). Phone = every Remote Control session in tmux.
const SECTIONS = [
  { key: "local", label: "Local", icon: "device-desktop", open: true },
  { key: "local-other", label: "Local, other windows", icon: "window", open: false },
  { key: "phone", label: "Phone", icon: "device-mobile", open: true },
  { key: "cloud", label: "Cloud", icon: "cloud", open: true },
];
let bySection = { local: [], "local-other": [], cloud: [], phone: [] };

class WhereTree {
  constructor() {
    this._ev = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._ev.event;
  }
  fire() {
    this._ev.fire();
  }
  getTreeItem(n) {
    if (n.section) {
      const list = bySection[n.section.key] || [];
      const it = new vscode.TreeItem(
        n.section.label,
        n.section.open ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed
      );
      it.id = `section:${n.section.key}`;
      it.iconPath = new vscode.ThemeIcon(n.section.icon);
      it.description = `${list.length}`;
      it.contextValue = `section-${n.section.key}${list.length ? " nonempty" : ""}`;
      return it;
    }
    const s = n.s;
    const [icon, color, word] = LIGHT[s.Status] || ["circle-outline", "disabledForeground", s.Status];
    const it = new vscode.TreeItem(nameOf(s), vscode.TreeItemCollapsibleState.None);
    it.id = `${n.key}:${s.ID}`;
    it.iconPath = new vscode.ThemeIcon(icon, new vscode.ThemeColor(color));
    it.description = [word, s.Group, s.Project].filter(Boolean).join(" · ");
    it.tooltip = new vscode.MarkdownString(
      `**${nameOf(s)}**\n\n${s.Name} · ${s.Project} · ${word} · up ${s.Up}${s.Link ? `\n\n${s.Link}` : ""}`
    );
    it.contextValue = [s.Where, s.Link ? "link" : ""].filter(Boolean).join(" ");
    return it;
  }
  getChildren(n) {
    if (!n) return SECTIONS.map((section) => ({ section }));
    if (n.section) return (bySection[n.section.key] || []).map((s) => ({ s, key: n.section.key }));
    return [];
  }
}

let lastRefreshError = "";
async function refresh() {
  let all;
  try {
    all = await sessions();
  } catch (e) {
    const msg = String(e.message || e);
    if (msg !== lastRefreshError) {   // the list refreshes every few seconds: log a failure once, not each time
      log.error(`refresh failed: ${msg}`);
      journal({ cmd: "refresh", event: "failed", level: "error", error: msg.slice(0, 500) });
    }
    lastRefreshError = msg;
    status.text = "$(device-mobile) ?";
    status.tooltip = `${msg}\n\nClick for the agentferry log`;
    status.command = "agentferry.showLog";
    status.show();
    return null;
  }
  if (lastRefreshError) {
    log.info("refresh works again");
    journal({ cmd: "refresh", event: "recovered" });
    lastRefreshError = "";
    status.command = "agentferryWhere.focus";
  }
  const folders = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
  const desk = all.filter((s) => s.Where === "desk" && s.Status !== "empty");
  phone = all.filter((s) => s.Where === "phone");
  bySection = {
    local: desk.filter((s) => folders.includes(s.Dir)),
    "local-other": desk.filter((s) => !folders.includes(s.Dir)),
    cloud: all.filter((s) => s.Where === "cloud"),
    phone,
  };
  tree.fire();
  const n = phone.length;
  vscode.commands.executeCommand("setContext", "agentferry.phoneCount", n);
  const nc = bySection.cloud.length;
  view.badge = n + nc ? { value: n + nc, tooltip: `${n} on the phone, ${nc} in the cloud` } : undefined;
  view.description = n ? `${phone.filter((s) => s.Status === "busy").length} working` : "";
  if (n) {
    status.text = `$(device-mobile) ${n}`;
    status.tooltip = `On the phone:\n${phone.map((s) => `• ${nameOf(s)} (${s.Status})`).join("\n")}\n\nClick to see them`;
    status.show();
  } else status.hide();
  return all;
}

// ---- moving -----------------------------------------------------------------------------------
async function move(a, dir, list, all, force) {
  const ids = list.map((s) => s.ID);
  const args = [dir, ...(force ? ["-f"] : []), ...ids];
  const label = list.length === 1 ? nameOf(list[0]) : `${list.length} sessions`;
  const verb = dir === "phone" ? "Sending to phone" : "Taking back to desk";
  if (dir === "desk") for (const s of list) await closeTabsFor(s, all); // stale stopped copies
  const res = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `agentferry: ${verb}: ${label}` },
    () => agentferry(args)
  );
  const movedN = (res.text.match(/^-> (phone|desk)/gm) || []).length;
  const skips = res.text.split("\n").filter((l) => /^skip /.test(l));
  a.step("ran", { args: args.join(" "), code: res.code, ms: res.ms, moved: movedN, skipped: skips.length, why: res.why }, res.code ? "warn" : "info");
  log.info(`[${a.id}] output:\n${res.text}`);
  await refresh();
  return { res, movedN, skips };
}

async function confirmBusy(a, list) {
  const busy = list.filter((s) => !["idle", "starting/exited", "cloud"].includes(s.Status));
  if (!busy.length) return { ok: true, force: false };
  a.step("asked: still working, move anyway?", { busy: busy.map(nameOf) });
  const go = await vscode.window.showWarningMessage(
    `${busy.map(nameOf).join(", ")} ${busy.length > 1 ? "are" : "is"} still working. Moving now cuts off that turn.`,
    { modal: true },
    "Move anyway",
    ...(list.length > busy.length ? ["Only the idle ones"] : [])
  );
  a.step("answer", { choice: go || "dismissed" });
  if (go === "Move anyway") return { ok: true, force: true };
  if (go === "Only the idle ones") return { ok: true, force: false };
  a.end("cancelled", { why: "busy warning dismissed" });
  return { ok: false };
}

function report(a, dir, list, r) {
  const { res, movedN, skips } = r;
  if (!movedN) {
    const why = skips[0] || res.text.split("\n").pop() || res.text || `exit ${res.code}`;
    a.end("failed", { why });
    vscode.window
      .showErrorMessage(`agentferry ${dir} didn't move it: ${why}`, "Show log")
      .then((b) => b && log.show(true));
    return false;
  }
  if (skips.length) {
    a.end("partial", { moved: movedN, skips });
    vscode.window
      .showWarningMessage(`Moved ${movedN}; ${skips.length} skipped (${skips.join("; ")})`, "Show log")
      .then((b) => b && log.show(true));
  } else a.end("moved", { moved: movedN, to: dir });
  return true;
}

async function sendToPhone(a, s, all) {
  a.step("send to phone", { session: nameOf(s), id: s.ID, status: s.Status });
  const c = await confirmBusy(a, [s]);
  if (!c.ok) return;
  const r = await move(a, "phone", [s], all, c.force);
  if (!report(a, "phone", [s], r)) return;
  let closed = 0;
  if (cfg("closeTabOnSend", true)) closed = await closeTabsFor(s, all);
  const link = (r.res.text.match(/https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+/) || [])[0];
  const b = await vscode.window.showInformationMessage(
    `On the phone: ${nameOf(s)}.${closed ? "" : " Its old tab is stopped; close it, don't type in it."}`,
    ...(link ? ["Copy link"] : [])
  );
  if (b === "Copy link") vscode.env.clipboard.writeText(link);
}

async function takeBack(a, list, all) {
  a.step("take back", { sessions: list.map(nameOf) });
  const c = await confirmBusy(a, list);
  if (!c.ok) return;
  const r = await move(a, "desk", list, all, c.force);
  if (!report(a, "desk", list, r)) return;
  const groups = [...new Set(list.map((s) => s.Group).filter(Boolean))];
  vscode.window.showInformationMessage(
    `Back on the desk: ${r.movedN === 1 ? nameOf(list[0]) : `${r.movedN} sessions`}.` +
      (groups.length ? ` Add to group ${groups.map((g) => `"${g}"`).join(", ")} from the tab's right-click menu.` : "")
  );
}

// ---- commands ---------------------------------------------------------------------------------
async function handoff(a) {
  let all;
  try {
    all = await sessions();
  } catch (e) {
    a.end("failed", { why: String(e.message || e) });
    vscode.window.showErrorMessage(String(e.message || e), "Show log").then((b) => b && log.show(true));
    return;
  }
  const folders = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
  const tabLabel = activeTabLabel();
  const items = all
    .filter((s) => (s.Where === "desk" && s.Status !== "empty") || s.Where === "phone" || s.Where === "cloud")
    .map((s) => {
      const toPhone = s.Where === "desk";
      const thisTab = toPhone && tabLabel && s.Title === tabLabel;
      const here = folders.includes(s.Dir);
      return {
        label: `${toPhone ? "$(device-desktop)" : s.Where === "cloud" ? "$(cloud)" : "$(device-mobile)"} ${nameOf(s)}`,
        description: [toPhone ? "→ phone" : "→ desk", thisTab ? "this tab" : "", !["idle", "cloud"].includes(s.Status) ? s.Status : "", s.Group]
          .filter(Boolean)
          .join(" · "),
        detail: `${s.Name} · ${s.Project} · up ${s.Up}`,
        s,
        toPhone,
        rank: (thisTab ? 0 : 10) + (here ? 0 : 2) + (toPhone ? 1 : 0),
      };
    })
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
  if (!items.length) {
    a.end("nothing", { why: "no sessions to move", seen: all.length });
    return vscode.window.showInformationMessage("agentferry: no desk or phone sessions to move.");
  }
  a.step("picker shown", { items: items.length, thisTab: tabLabel || "" });
  const shown = [];
  let last = "";
  for (const it of items) {
    const sec = it.rank % 10 < 2 ? "This window" : "Other windows";
    if (sec !== last) shown.push({ label: sec, kind: vscode.QuickPickItemKind.Separator });
    last = sec;
    shown.push(it);
  }
  const pick = await vscode.window.showQuickPick(shown, {
    title: "agentferry: send a Claude session to the phone, or take one back",
    placeHolder: "desktop icon = on the desk → phone   ·   phone icon = on the phone → desk",
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!pick || !pick.s) return a.end("cancelled", { why: "list closed without a pick" });
  a.step("picked", { session: nameOf(pick.s), to: pick.toPhone ? "phone" : "desk" });
  if (pick.toPhone) await sendToPhone(a, pick.s, all);
  else await takeBack(a, [pick.s], all);
}

async function takeBackItem(a, n) {
  const all = await refresh();
  const cur = all && all.find((x) => x.ID === (n && n.s && n.s.ID));
  if (!cur || !["phone", "cloud"].includes(cur.Where)) {
    a.end("nothing", { why: all ? "no longer on the phone or in the cloud" : "session list failed" });
    return vscode.window.showInformationMessage("agentferry: that session is no longer on the phone or in the cloud.");
  }
  await takeBack(a, [cur], all);
}

async function sendPhoneItem(a, n) {
  const all = await refresh();
  const cur = all && all.find((x) => x.ID === (n && n.s && n.s.ID));
  if (!cur || cur.Where !== "desk") {
    a.end("nothing", { why: all ? "no longer a local tab" : "session list failed" });
    return vscode.window.showInformationMessage("agentferry: that session is no longer a local tab.");
  }
  await sendToPhone(a, cur, all);
}

async function sendCloudItem(a, n) {
  const all = await refresh();
  const cur = all && all.find((x) => x.ID === (n && n.s && n.s.ID));
  if (!cur || !["desk", "phone"].includes(cur.Where)) {
    a.end("nothing", { why: all ? "no longer local or on the phone" : "session list failed" });
    return vscode.window.showInformationMessage("agentferry: that session is no longer local or on the phone.");
  }
  a.step("move to cloud", { session: nameOf(cur), id: cur.ID, from: cur.Where });
  const go = await vscode.window.showWarningMessage(
    `Move "${nameOf(cur)}" to the cloud?`,
    {
      modal: true,
      detail:
        "Claude Code can't move a whole conversation to the cloud, so this starts a NEW cloud session in this repo " +
        "with a summary of the conversation (its last messages), then stops the copy here. The full history stays on " +
        "this computer. The cloud starts from what is pushed to GitHub, without uncommitted changes.",
    },
    "Move to cloud"
  );
  if (go !== "Move to cloud") return a.end("cancelled", { why: "cloud question dismissed" });
  const c = await confirmBusy(a, [cur]);
  if (!c.ok) return;
  const r = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `agentferry: Moving to the cloud: ${nameOf(cur)}` },
    () => agentferry(["cloud", ...(c.force ? ["-f"] : []), cur.ID])
  );
  a.step("ran", { args: `cloud ${cur.ID}`, code: r.code, ms: r.ms, why: r.why }, r.code ? "warn" : "info");
  log.info(`[${a.id}] output:\n${r.text}`);
  await refresh();
  const link = (r.text.match(/https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+/) || [])[0];
  if (r.code !== 0 || !link) {
    const why = r.text.split("\n").find((l) => /skip|!/.test(l)) || r.text.slice(0, 200) || `exit ${r.code}`;
    a.end("failed", { why });
    const b = await vscode.window.showErrorMessage(`agentferry cloud didn't move it: ${why}`, "Show log");
    if (b) log.show(true);
    return;
  }
  a.end("moved", { to: "cloud" });
  if (cfg("closeTabOnSend", true) && cur.Where === "desk") await closeTabsFor(cur, all);
  const note = (r.text.match(/note: (.*)/) || [])[1];
  const b = await vscode.window.showInformationMessage(
    `In the cloud: ${nameOf(cur)}.${note ? ` ${note}` : ""}`,
    "Open in browser",
    "Copy link"
  );
  if (b === "Open in browser") vscode.env.openExternal(vscode.Uri.parse(link));
  if (b === "Copy link") vscode.env.clipboard.writeText(link);
}

async function forgetCloudItem(a, n) {
  if (!n || !n.s) return a.end("nothing", { why: "no session given" });
  const go = await vscode.window.showWarningMessage(
    `Remove "${nameOf(n.s)}" from the Cloud list?`,
    { modal: true, detail: "Only agentferry's list. The session itself stays on claude.ai/code until you archive it there." },
    "Remove"
  );
  if (go !== "Remove") return a.end("cancelled", { why: "remove question dismissed" });
  const r = await agentferry(["cloud", "--forget", n.s.ID]);
  log.info(`[${a.id}] output:\n${r.text}`);
  a.end(r.code ? "failed" : "moved", { to: "forgotten", code: r.code });
  refresh();
}

async function takeAllBack(a, n) {
  const where = n && n.section && n.section.key === "cloud" ? "cloud" : "phone";
  const all = await refresh();
  const list = (all || []).filter((s) => s.Where === where);
  if (!list.length) {
    a.end("nothing", { why: all ? `nothing ${where === "cloud" ? "in the cloud" : "on the phone"}` : "session list failed" });
    return vscode.window.showInformationMessage(`agentferry: nothing ${where === "cloud" ? "in the cloud" : "on the phone"}.`);
  }
  const go = await vscode.window.showWarningMessage(
    `Take all ${list.length} back to the desk?\n${list.map((s) => `• ${nameOf(s)} (${s.Project})`).join("\n")}`,
    { modal: true },
    "Take all back"
  );
  if (go === "Take all back") await takeBack(a, list, all);
  else a.end("cancelled", { why: "take-all question dismissed" });
}

// ---- debugging --------------------------------------------------------------------------------
function tailJournal(n, pid) {
  let lines = [];
  try {
    lines = fs.readFileSync(journalPath(), "utf8").split("\n").filter(Boolean);
  } catch {}
  return lines
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter((e) => e && (!pid || e.pid === pid))
    .slice(-n);
}

// For bug reports: versions, settings and this window's recent events. Copied, not sent anywhere.
async function copyDebugInfo(a) {
  const ver = async (file, args) => {
    const env = { ...process.env, PATH: `${process.env.PATH || ""}:${path.join(os.homedir(), ".local/bin")}` };
    return new Promise((r) =>
      execFile(file, args, { env, timeout: 10_000 }, (err, so) => r(err ? `not found (${err.code})` : `${so}`.trim().split("\n")[0]))
    );
  };
  const cli = await agentferry(["--version"]);
  const info = [
    `agentferry extension ${extVersion}; CLI ${cli.code ? `failed (${cli.text.slice(0, 200)})` : cli.text}`,
    `agentferry.path: ${customPath() || "(bundled)"}`,
    `VS Code ${vscode.version}; ${process.platform} ${os.release()}; log level ${vscode.LogLevel ? vscode.LogLevel[log.logLevel] : log.logLevel}`,
    `claude: ${await ver("claude", ["--version"])}; tmux: ${await ver("tmux", ["-V"])}; python3: ${await ver("python3", ["--version"])}`,
    `last refresh error: ${lastRefreshError || "none"}`,
    "",
    "Recent events in this window:",
    ...tailJournal(40, process.pid).map((e) => JSON.stringify(e)),
  ].join("\n");
  await vscode.env.clipboard.writeText(info);
  a.end("moved", { to: "clipboard" });
  const b = await vscode.window.showInformationMessage(
    "agentferry: debug info copied. It has session titles; check it before pasting it anywhere public.",
    "Show log",
    "Open an issue"
  );
  if (b === "Show log") log.show(true);
  if (b === "Open an issue") vscode.env.openExternal(vscode.Uri.parse("https://github.com/mrdole/agentferry/issues/new"));
}

function activate(context) {
  extDir = context.extensionPath;
  extVersion = (context.extension && context.extension.packageJSON && context.extension.packageJSON.version) || "?";
  log = vscode.window.createOutputChannel("agentferry", { log: true });
  log.info(`agentferry ${extVersion} in window "${windowName()}" (pid ${process.pid}); events: ${journalPath()}`);
  checkNeeds();
  tree = new WhereTree();
  view = vscode.window.createTreeView("agentferryWhere", { treeDataProvider: tree });
  status = vscode.window.createStatusBarItem("agentferry.phone", vscode.StatusBarAlignment.Left, 50);
  status.name = "agentferry: on the phone";
  status.command = "agentferryWhere.focus";
  context.subscriptions.push(
    log,
    view,
    status,
    vscode.commands.registerCommand("agentferry.handoff", guarded("handoff", handoff)),
    vscode.commands.registerCommand("agentferry.takeBack", guarded("takeBack", takeBackItem)),
    vscode.commands.registerCommand("agentferry.takeAllBack", guarded("takeAllBack", takeAllBack)),
    vscode.commands.registerCommand("agentferry.sendPhone", guarded("sendPhone", sendPhoneItem)),
    vscode.commands.registerCommand("agentferry.sendCloud", guarded("sendCloud", sendCloudItem)),
    vscode.commands.registerCommand("agentferry.forgetCloud", guarded("forgetCloud", forgetCloudItem)),
    vscode.commands.registerCommand("agentferry.showLog", () => log.show(true)),
    vscode.commands.registerCommand("agentferry.copyDebugInfo", guarded("copyDebugInfo", copyDebugInfo)),
    vscode.commands.registerCommand("agentferry.openCloud", (n) => n && n.s && n.s.Link && vscode.env.openExternal(vscode.Uri.parse(n.s.Link))),
    vscode.commands.registerCommand("agentferry.copyLink", (n) => n && n.s && n.s.Link && vscode.env.clipboard.writeText(n.s.Link)),
    vscode.commands.registerCommand("agentferry.refresh", refresh),
    vscode.window.onDidChangeWindowState((w) => w.focused && refresh())
  );
  const every = Math.max(5, cfg("refreshSeconds", 15)) * 1000;
  const timer = setInterval(() => vscode.window.state.focused && refresh(), every);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
  refresh();
}

function deactivate() {}

module.exports = { activate, deactivate };
