// agentferry for VS Code: move Claude Code sessions between VS Code (local), the phone (Remote Control) and the cloud.
// All the moving is done by the bundled agentferry CLI (bin/agentferry, bin/agentferry-handoff); this file is buttons, a list and lights.
// Not affiliated with Anthropic.
const vscode = require("vscode");
const { execFile } = require("child_process");
const os = require("os");
const path = require("path");

let out, tree, view, status;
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

// The bundled agentferry (bin/agentferry next to this file) unless agentferry.path names another one.
function agentferry(args) {
  const custom = customPath();
  const env = { ...process.env, PATH: `${process.env.PATH || ""}:${path.join(os.homedir(), ".local/bin")}` };
  const [file, argv] = custom ? [custom, args] : ["python3", [path.join(extDir, "bin", "agentferry"), ...args]];
  return new Promise((resolve) => {
    execFile(file, argv, { env, timeout: 360_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, text: `${stdout}${stderr}`.trim(), err })
    );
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
      if (--left === 0 && missing.length)
        vscode.window.showWarningMessage(`agentferry needs ${missing.join(", ")} on PATH for moving sessions.`);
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

async function refresh() {
  let all;
  try {
    all = await sessions();
  } catch (e) {
    status.text = "$(device-mobile) ?";
    status.tooltip = String(e.message || e);
    status.show();
    return null;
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
async function move(dir, list, all, force) {
  const ids = list.map((s) => s.ID);
  const args = [dir, ...(force ? ["-f"] : []), ...ids];
  const label = list.length === 1 ? nameOf(list[0]) : `${list.length} sessions`;
  const verb = dir === "phone" ? "Sending to phone" : "Taking back to desk";
  if (dir === "desk") for (const s of list) await closeTabsFor(s, all); // stale stopped copies
  const res = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `agentferry: ${verb}: ${label}` },
    () => agentferry(args)
  );
  out.appendLine(`$ agentferry ${args.join(" ")}\n${res.text}\n`);
  const movedN = (res.text.match(/^-> (phone|desk)/gm) || []).length;
  const skips = res.text.split("\n").filter((l) => /^skip /.test(l));
  await refresh();
  return { res, movedN, skips };
}

async function confirmBusy(list) {
  const busy = list.filter((s) => !["idle", "starting/exited", "cloud"].includes(s.Status));
  if (!busy.length) return { ok: true, force: false };
  const go = await vscode.window.showWarningMessage(
    `${busy.map(nameOf).join(", ")} ${busy.length > 1 ? "are" : "is"} still working. Moving now cuts off that turn.`,
    { modal: true },
    "Move anyway",
    ...(list.length > busy.length ? ["Only the idle ones"] : [])
  );
  if (go === "Move anyway") return { ok: true, force: true };
  if (go === "Only the idle ones") return { ok: true, force: false };
  return { ok: false };
}

function report(dir, list, r) {
  const { res, movedN, skips } = r;
  if (!movedN) {
    vscode.window
      .showErrorMessage(`agentferry ${dir} didn't move it: ${skips[0] || res.text.split("\n").pop() || res.text}`, "Show output")
      .then((b) => b && out.show(true));
    return false;
  }
  if (skips.length)
    vscode.window
      .showWarningMessage(`Moved ${movedN}; ${skips.length} skipped (${skips.join("; ")})`, "Show output")
      .then((b) => b && out.show(true));
  return true;
}

async function sendToPhone(s, all) {
  const c = await confirmBusy([s]);
  if (!c.ok) return;
  const r = await move("phone", [s], all, c.force);
  if (!report("phone", [s], r)) return;
  let closed = 0;
  if (cfg("closeTabOnSend", true)) closed = await closeTabsFor(s, all);
  const link = (r.res.text.match(/https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+/) || [])[0];
  const b = await vscode.window.showInformationMessage(
    `On the phone: ${nameOf(s)}.${closed ? "" : " Its old tab is stopped; close it, don't type in it."}`,
    ...(link ? ["Copy link"] : [])
  );
  if (b === "Copy link") vscode.env.clipboard.writeText(link);
}

async function takeBack(list, all) {
  const c = await confirmBusy(list);
  if (!c.ok) return;
  const r = await move("desk", list, all, c.force);
  if (!report("desk", list, r)) return;
  const groups = [...new Set(list.map((s) => s.Group).filter(Boolean))];
  vscode.window.showInformationMessage(
    `Back on the desk: ${r.movedN === 1 ? nameOf(list[0]) : `${r.movedN} sessions`}.` +
      (groups.length ? ` Add to group ${groups.map((g) => `"${g}"`).join(", ")} from the tab's right-click menu.` : "")
  );
}

// ---- commands ---------------------------------------------------------------------------------
async function handoff() {
  let all;
  try {
    all = await sessions();
  } catch (e) {
    vscode.window.showErrorMessage(String(e.message || e));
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
  if (!items.length) return vscode.window.showInformationMessage("agentferry: no desk or phone sessions to move.");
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
  if (!pick || !pick.s) return;
  if (pick.toPhone) await sendToPhone(pick.s, all);
  else await takeBack([pick.s], all);
}

async function takeBackItem(n) {
  const all = await refresh();
  const cur = all && all.find((x) => x.ID === (n && n.s && n.s.ID));
  if (!cur || !["phone", "cloud"].includes(cur.Where))
    return vscode.window.showInformationMessage("agentferry: that session is no longer on the phone or in the cloud.");
  await takeBack([cur], all);
}

async function sendPhoneItem(n) {
  const all = await refresh();
  const cur = all && all.find((x) => x.ID === (n && n.s && n.s.ID));
  if (!cur || cur.Where !== "desk") return vscode.window.showInformationMessage("agentferry: that session is no longer a local tab.");
  await sendToPhone(cur, all);
}

async function sendCloudItem(n) {
  const all = await refresh();
  const cur = all && all.find((x) => x.ID === (n && n.s && n.s.ID));
  if (!cur || !["desk", "phone"].includes(cur.Where))
    return vscode.window.showInformationMessage("agentferry: that session is no longer local or on the phone.");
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
  if (go !== "Move to cloud") return;
  const c = await confirmBusy([cur]);
  if (!c.ok) return;
  const r = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `agentferry: Moving to the cloud: ${nameOf(cur)}` },
    () => agentferry(["cloud", ...(c.force ? ["-f"] : []), cur.ID])
  );
  out.appendLine(`$ agentferry cloud ${cur.ID}\n${r.text}\n`);
  await refresh();
  const link = (r.text.match(/https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+/) || [])[0];
  if (r.code !== 0 || !link) {
    const b = await vscode.window.showErrorMessage(
      `agentferry cloud didn't move it: ${r.text.split("\n").find((l) => /skip|!/.test(l)) || r.text.slice(0, 200)}`,
      "Show output"
    );
    if (b) out.show(true);
    return;
  }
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

async function forgetCloudItem(n) {
  if (!n || !n.s) return;
  const go = await vscode.window.showWarningMessage(
    `Remove "${nameOf(n.s)}" from the Cloud list?`,
    { modal: true, detail: "Only agentferry's list. The session itself stays on claude.ai/code until you archive it there." },
    "Remove"
  );
  if (go !== "Remove") return;
  const r = await agentferry(["cloud", "--forget", n.s.ID]);
  out.appendLine(`$ agentferry cloud --forget ${n.s.ID}\n${r.text}\n`);
  refresh();
}

async function takeAllBack(n) {
  const where = n && n.section && n.section.key === "cloud" ? "cloud" : "phone";
  const all = await refresh();
  const list = (all || []).filter((s) => s.Where === where);
  if (!list.length) return vscode.window.showInformationMessage(`agentferry: nothing ${where === "cloud" ? "in the cloud" : "on the phone"}.`);
  const go = await vscode.window.showWarningMessage(
    `Take all ${list.length} back to the desk?\n${list.map((s) => `• ${nameOf(s)} (${s.Project})`).join("\n")}`,
    { modal: true },
    "Take all back"
  );
  if (go === "Take all back") await takeBack(list, all);
}

function activate(context) {
  extDir = context.extensionPath;
  checkNeeds();
  out = vscode.window.createOutputChannel("agentferry");
  tree = new WhereTree();
  view = vscode.window.createTreeView("agentferryWhere", { treeDataProvider: tree });
  status = vscode.window.createStatusBarItem("agentferry.phone", vscode.StatusBarAlignment.Left, 50);
  status.name = "agentferry: on the phone";
  status.command = "agentferryWhere.focus";
  context.subscriptions.push(
    out,
    view,
    status,
    vscode.commands.registerCommand("agentferry.handoff", handoff),
    vscode.commands.registerCommand("agentferry.takeBack", takeBackItem),
    vscode.commands.registerCommand("agentferry.takeAllBack", takeAllBack),
    vscode.commands.registerCommand("agentferry.sendPhone", sendPhoneItem),
    vscode.commands.registerCommand("agentferry.sendCloud", sendCloudItem),
    vscode.commands.registerCommand("agentferry.forgetCloud", forgetCloudItem),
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
