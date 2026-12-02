"""CLI tests: agentferry and agentferry-handoff against a fake home.

Nothing real is touched: HOME, CLAUDE_CONFIG_DIR, XDG_* and the VS Code state db point into a temp dir,
and tmux / claude / code are stand-ins on PATH that record how they were called.
Run: python3 -m unittest discover -s tests -v
"""
import json
import os
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
AF = REPO / "bin" / "agentferry"
HANDOFF = REPO / "bin" / "agentferry-handoff"
HOSTILE = ["x;touch PWNED", "$(touch PWNED)", "`touch PWNED`", "a'b\"c", "-rf --help", "név ünicode"]

FAKE_TMUX = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["FAKE_LOG"], "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\n")
cmd = sys.argv[1] if len(sys.argv) > 1 else ""
if cmd == "list-windows":
    p = os.environ.get("FAKE_TMUX_WINDOWS", "")
    if p and os.path.exists(p):
        sys.stdout.write(open(p).read())
        sys.exit(0)
    sys.exit(1)
if cmd == "has-session":
    sys.exit(1)
if cmd == "capture-pane":
    print("Remote Control: https://claude.ai/code/session_TEST123")
if cmd in ("new-window", "new-session") and "-P" in sys.argv:
    print("@7")
sys.exit(0)
'''
# claude / code: record argv, do nothing.
FAKE_RECORDER = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["FAKE_LOG"], "a") as f:
    f.write(json.dumps([os.path.basename(sys.argv[0])] + sys.argv[1:]) + "\n")
'''


class FakeHome:
    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="agentferry-test-")
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        self.claude = self.home / ".claude"
        (self.claude / "sessions").mkdir(parents=True)
        (self.claude / "projects").mkdir()
        self.state = self.root / "state"
        self.state.mkdir()
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.log = self.root / "calls.jsonl"
        self.log.touch()
        self.windows = self.root / "windows.tsv"
        self.vsdb = self.root / "state.vscdb"
        self.work = self.root / "work"  # cwd for commands: PWNED would land here
        self.work.mkdir()
        for name, body in (("tmux", FAKE_TMUX), ("claude", FAKE_RECORDER), ("code", FAKE_RECORDER)):
            p = self.bin / name
            p.write_text(body)
            p.chmod(p.stat().st_mode | stat.S_IXUSR)
        self.procs = []

    def env(self, **extra):
        e = {
            "HOME": str(self.home),
            "PATH": f"{self.bin}:{os.environ['PATH']}",
            "CLAUDE_CONFIG_DIR": str(self.claude),
            "XDG_STATE_HOME": str(self.state),
            "XDG_CONFIG_HOME": str(self.root / "config"),
            "AGENTFERRY_VSCODE_DB": str(self.vsdb),
            "FAKE_LOG": str(self.log),
            "FAKE_TMUX_WINDOWS": str(self.windows),
            "USER": os.environ.get("USER", "test"),
            "LANG": "C.UTF-8",
        }
        e.update(extra)
        return e

    def live_pid(self):
        # Not our child: a stopped child would stay a zombie, and `kill -0` still sees zombies.
        out = subprocess.run(["sh", "-c", "sleep 300 >/dev/null 2>&1 & echo $!"], capture_output=True, text=True)
        pid = int(out.stdout)
        self.procs.append(pid)
        return pid

    def session(self, sid, name, cwd, entrypoint="claude-vscode", status="idle", transcript=True, title=None,
                ai_title=None, name_source="derived"):
        pid = self.live_pid()
        (self.claude / "sessions" / f"{pid}.json").write_text(json.dumps({
            "pid": pid, "sessionId": sid, "cwd": cwd, "name": name, "nameSource": name_source,
            "entrypoint": entrypoint, "status": status, "startedAt": int(time.time() * 1000)}))
        if transcript:
            d = self.claude / "projects" / cwd.replace("/", "-").replace(".", "-")
            d.mkdir(parents=True, exist_ok=True)
            lines = [{"type": "user", "message": "hi"}]
            if ai_title is not None:
                lines.append({"type": "ai-title", "aiTitle": ai_title})
            if title is not None:
                lines.append({"type": "custom-title", "customTitle": title})
            # Claude Code writes compact JSON lines
            (d / f"{sid}.jsonl").write_text(
                "\n".join(json.dumps(x, separators=(",", ":"), ensure_ascii=False) for x in lines) + "\n")
        return pid

    def vscode_groups(self, folder, groups):
        con = sqlite3.connect(self.vsdb)
        con.execute("create table if not exists ItemTable (key text primary key, value blob)")
        con.execute("insert or replace into ItemTable values (?, ?)",
                    ("Anthropic.claude-code", json.dumps({f"sessionGroups:{folder}": groups})))
        con.commit()
        con.close()

    def calls(self):
        return [json.loads(l) for l in self.log.read_text().splitlines() if l.strip()]

    def close(self):
        for pid in self.procs:
            try:
                os.kill(pid, 9)
            except ProcessLookupError:
                pass
        self.tmp.cleanup()


def run(args, fh, prog=AF, **env):
    cmd = [sys.executable, "-I", str(prog), *args] if prog == AF else ["bash", str(prog), *args]
    return subprocess.run(cmd, env=fh.env(**env), cwd=fh.work, capture_output=True, text=True, timeout=120)


SID1 = "11111111-1111-4111-8111-111111111111"
SID2 = "22222222-2222-4222-8222-222222222222"
SID3 = "33333333-3333-4333-8333-333333333333"


class AgentferryCLI(unittest.TestCase):
    def setUp(self):
        self.fh = FakeHome()
        self.addCleanup(self.fh.close)

    def ps_json(self, **env):
        r = run(["ps", "--format", "json"], self.fh, **env)
        self.assertEqual(r.returncode, 0, r.stderr)
        return {s["ID"]: s for s in json.loads(r.stdout)}

    def test_version_and_help(self):
        for a in (["--version"], ["help"]):
            r = run(a, self.fh)
            self.assertEqual(r.returncode, 0, r.stderr)
        self.assertRegex(run(["--version"], self.fh).stdout, r"^agentferry \d+\.\d+\.\d+")

    def test_ps_finds_desk_terminal_phone(self):
        proj = str(self.fh.home / "Projects" / "app")
        self.fh.session(SID1, "app-desk", proj, title="Fix the login page")
        self.fh.session(SID2, "app-term", proj, entrypoint="cli")
        self.fh.session(SID3, "ignored-name", proj, entrypoint="cli")
        self.fh.windows.write_text(f"app-phone\t{SID3}\t{proj}\tWork\n")
        self.fh.vscode_groups(proj, [{"name": "Frontend", "sessionIds": [SID1]}])
        ss = self.ps_json()
        self.assertEqual(ss[SID1]["Where"], "desk")
        self.assertEqual(ss[SID1]["Group"], "Frontend")
        self.assertEqual(ss[SID1]["Title"], "Fix the login page")
        self.assertEqual(ss[SID2]["Where"], "terminal")
        self.assertEqual(ss[SID3]["Where"], "phone")
        self.assertEqual(ss[SID1]["Name"], "fix-the-login-page")
        self.assertEqual(ss[SID3]["Name"], "app-phone")
        self.assertEqual(ss[SID3]["Link"], "https://claude.ai/code/session_TEST123")

    def test_names_come_from_titles_not_placeholders(self):
        proj = str(self.fh.home / "Projects" / "house")
        self.fh.session(SID1, "house-8b", proj, ai_title="Handoff naming issues")
        self.fh.session(SID2, "house-b7", proj, ai_title="AI guess", title="Wall photos: follow-up?")
        self.fh.session(SID3, "My own name", proj, ai_title="AI guess 2", name_source="user")
        ss = self.ps_json()
        self.assertEqual(ss[SID1]["Name"], "handoff-naming-issues")
        self.assertEqual(ss[SID2]["Name"], "wall-photos-follow-up")
        self.assertEqual(ss[SID3]["Name"], "my-own-name")
        # the old placeholder name, the title and an id prefix all still find it
        for alias in ("house-8b", "Handoff naming issues", "handoff-naming", SID1[:8]):
            r = run(["inspect", alias], self.fh)
            self.assertEqual(r.returncode, 0, alias + r.stderr)
            self.assertEqual(json.loads(r.stdout)["ID"], SID1)

    def test_shared_titles_stay_unique(self):
        proj = str(self.fh.home / "p")
        for sid, n in ((SID1, "p-63"), (SID2, "p-dd")):
            self.fh.session(sid, n, proj, ai_title="House app handoff")
        ss = self.ps_json()
        self.assertEqual({ss[SID1]["Name"], ss[SID2]["Name"]}, {"house-app-handoff-1111", "house-app-handoff-2222"})
        self.assertNotEqual(run(["inspect", "House app handoff"], self.fh).returncode, 0)  # ambiguous
        r = run(["inspect", "p-dd"], self.fh)
        self.assertEqual(json.loads(r.stdout)["ID"], SID2)

    def test_phone_row_is_found_by_sid_and_titled(self):
        """A resumed phone session re-registers under a new placeholder; the row still uses the window's @sid."""
        proj = str(self.fh.home / "p")
        self.fh.session(SID3, "p-7b", proj, entrypoint="cli", ai_title="Spoolman plate builds")
        self.fh.windows.write_text(f"p-39\t{SID3}\t{proj}\t\t@15\t\n")
        ss = self.ps_json()
        self.assertEqual(ss[SID3]["Where"], "phone")
        self.assertEqual(ss[SID3]["Name"], "spoolman-plate-builds")
        self.fh.log.write_text("")
        r = run(["stop", "p-39"], self.fh)  # the old window name still works
        self.assertEqual(r.returncode, 0, r.stderr)
        kills = [c for c in self.fh.calls() if c and c[0] == "kill-window"]
        self.assertEqual(kills, [["kill-window", "-t", "@15"]])

    def test_dead_and_broken_registry_entries_are_skipped(self):
        proj = str(self.fh.home / "p")
        (self.fh.claude / "sessions" / "999999.json").write_text(json.dumps(
            {"pid": 999999999, "sessionId": SID1, "cwd": proj, "entrypoint": "cli"}))
        (self.fh.claude / "sessions" / "bad.json").write_text("{not json")
        self.assertEqual(self.ps_json(), {})
        r = run(["ps"], self.fh)
        self.assertIn("(no live sessions)", r.stdout)

    def test_hostile_names_are_data(self):
        proj = str(self.fh.home / "p")
        for i, name in enumerate(HOSTILE):
            sid = f"{i:08d}-0000-4000-8000-000000000000"
            self.fh.session(sid, name, proj, entrypoint="cli", title=name)
        ss = self.ps_json()
        self.assertEqual(sorted(s["Label"] for s in ss.values()), sorted(HOSTILE))
        self.assertEqual(sorted(s["Title"] for s in ss.values()), sorted(HOSTILE))
        self.assertEqual(len({s["Name"] for s in ss.values()}), len(HOSTILE))
        r = run(["ps", "--format", "{{.Name}}"], self.fh)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse((self.fh.work / "PWNED").exists())

    def test_filter_and_usage_errors(self):
        proj = str(self.fh.home / "p")
        self.fh.session(SID1, "alpha", proj, entrypoint="cli")
        self.fh.session(SID2, "beta", proj)
        r = run(["ps", "--filter", "where=desk", "--format", "{{.Name}}"], self.fh)
        self.assertEqual(r.stdout.split(), ["beta"])
        self.assertEqual(run(["ps", "--filter", "nope"], self.fh).returncode, 2)
        self.assertEqual(run(["ps", "--filter", "color=red"], self.fh).returncode, 2)
        self.assertEqual(run(["ps", "--format"], self.fh).returncode, 2)

    def test_old_ccr_env_names_still_work(self):
        self.fh.windows.write_text("")
        run(["ps"], self.fh, CCR_TMUX_SESSION="oldname")
        targets = [c[c.index("-t") + 1] for c in self.fh.calls() if c and c[0] == "list-windows"]
        self.assertIn("oldname", targets)
        self.fh.log.write_text("")
        run(["ps"], self.fh, CCR_TMUX_SESSION="oldname", AGENTFERRY_TMUX_SESSION="newname")
        targets = [c[c.index("-t") + 1] for c in self.fh.calls() if c and c[0] == "list-windows"]
        self.assertEqual(set(targets), {"newname"})

    def test_state_folder_moves_from_ccr(self):
        old = self.fh.state / "ccr"
        old.mkdir()
        (old / "cloud.json").write_text("[]")
        self.assertEqual(run(["ps"], self.fh).returncode, 0)
        self.assertFalse(old.exists())
        self.assertTrue((self.fh.state / "agentferry" / "cloud.json").exists())

    def test_state_folder_not_overwritten(self):
        (self.fh.state / "ccr").mkdir()
        (self.fh.state / "ccr" / "cloud.json").write_text('["old"]')
        (self.fh.state / "agentferry").mkdir()
        (self.fh.state / "agentferry" / "cloud.json").write_text("[]")
        run(["ps"], self.fh)
        self.assertEqual((self.fh.state / "agentferry" / "cloud.json").read_text(), "[]")
        self.assertTrue((self.fh.state / "ccr").exists())


class Events(unittest.TestCase):
    """agentferry events: the journal the VS Code extension and terminal moves write."""

    def setUp(self):
        self.fh = FakeHome()
        self.addCleanup(self.fh.close)
        self.journal = self.fh.state / "agentferry" / "events.jsonl"

    def write(self, events, path=None):
        path = path or self.journal
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a") as f:
            for e in events:
                f.write(json.dumps(e) + "\n")

    def test_empty(self):
        r = run(["events"], self.fh)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("no events yet", r.stdout)

    def test_lines_levels_and_bad_lines(self):
        self.write([
            {"ts": "2026-12-02T08:00:00.000Z", "src": "vscode", "window": "myapp", "pid": 1, "action": "a.1",
             "cmd": "handoff", "event": "end cancelled", "why": "list closed without a pick"},
            {"ts": "2026-12-02T08:00:01.000Z", "src": "vscode", "window": "w", "pid": 1, "action": "a.2",
             "cmd": "sendPhone", "event": "end failed", "level": "error", "why": "skip x: busy"},
        ])
        with self.journal.open("a") as f:
            f.write("not json\n[1,2]\n")
        r = run(["events"], self.fh)
        self.assertEqual(r.returncode, 0, r.stderr)
        lines = r.stdout.splitlines()
        self.assertEqual(len(lines), 2, r.stdout)
        self.assertIn("[a.1] handoff: end cancelled", lines[0])
        self.assertIn('why="list closed without a pick"', lines[0])
        self.assertIn("!! ", lines[1])
        raw = run(["events", "--json", "-n", "1"], self.fh).stdout.splitlines()
        self.assertEqual(json.loads(raw[0])["action"], "a.2")

    def test_reads_rotated_file_for_older_events(self):
        old = self.journal.with_name("events.jsonl.1")
        self.write([{"ts": "2026-12-01T00:00:00Z", "cmd": "c", "event": "old"}], old)
        self.write([{"ts": "2026-12-02T00:00:00Z", "cmd": "c", "event": "new"}])
        out = run(["events", "-n", "5"], self.fh).stdout
        self.assertLess(out.index("c: old"), out.index("c: new"))

    def test_usage(self):
        for bad in (["-n", "x"], ["extra"], ["-n"]):
            self.assertEqual(run(["events", *bad], self.fh).returncode, 2, bad)

    def test_terminal_moves_are_recorded(self):
        proj = str(self.fh.home / "p")
        self.fh.session(SID1, "p-39", proj, ai_title="Some title")
        run(["phone", "Some title"], self.fh)
        ev = [json.loads(line) for line in self.journal.read_text().splitlines()]
        self.assertEqual(ev[-1]["src"], "cli")
        self.assertEqual((ev[-1]["cmd"], ev[-1]["event"]), ("phone", "run"))


class HandoffCLI(unittest.TestCase):
    def setUp(self):
        self.fh = FakeHome()
        self.addCleanup(self.fh.close)

    def test_status_lists_desk(self):
        proj = str(self.fh.home / "p")
        self.fh.session(SID1, "deskone", proj)
        r = run([], self.fh, prog=HANDOFF)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("deskone", r.stdout)

    def test_phone_runs_hostile_name_as_data(self):
        """desk -> phone with a hostile session name: run the exact command tmux got through sh."""
        proj = str(self.fh.home / "p")
        name = "x;touch PWNED $(touch PWNED2)"
        pid = self.fh.session(SID1, name, proj)
        r = run(["phone", name], self.fh, prog=HANDOFF)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("1 moved", r.stdout)
        news = [c for c in self.fh.calls() if c and c[0] in ("new-session", "new-window")]
        self.assertEqual(len(news), 1, self.fh.calls())
        shell_cmd = news[0][-1]
        # tmux runs this through sh -c; do the same with the fake claude on PATH.
        subprocess.run(["sh", "-c", shell_cmd], env=self.fh.env(), cwd=self.fh.work, check=True, timeout=30)
        self.assertFalse((self.fh.work / "PWNED").exists())
        self.assertFalse((self.fh.work / "PWNED2").exists())
        claude_calls = [c for c in self.fh.calls() if c and c[0] == "claude"]
        self.assertEqual(claude_calls[-1], ["claude", "--resume", SID1, "--remote-control", name])
        # the VS Code copy was stopped
        self.assertNotEqual(subprocess.run(["kill", "-0", str(pid)], stderr=subprocess.DEVNULL).returncode, 0)

    def test_phone_uses_title_for_remote_control_and_window(self):
        proj = str(self.fh.home / "p")
        self.fh.session(SID1, "p-39", proj, ai_title="Spoolman: plate builds")
        r = run(["phone", "spoolman-plate-builds"], self.fh, prog=HANDOFF)
        self.assertIn("1 moved", r.stdout, r.stdout + r.stderr)
        new = [c for c in self.fh.calls() if c and c[0] in ("new-session", "new-window")][0]
        self.assertEqual(new[new.index("-n") + 1], "spoolman-plate-builds")
        subprocess.run(["sh", "-c", new[-1]], env=self.fh.env(), cwd=self.fh.work, check=True, timeout=30)
        claude_calls = [c for c in self.fh.calls() if c and c[0] == "claude"]
        self.assertEqual(claude_calls[-1], ["claude", "--resume", SID1, "--remote-control", "Spoolman: plate builds"])
        sets = [c for c in self.fh.calls() if c and c[0] == "set-option"]
        self.assertTrue(sets and all(c[c.index("-t") + 1] == "@7" for c in sets), sets)

    def test_agentferry_phone_resolves_names_to_ids(self):
        proj = str(self.fh.home / "p")
        self.fh.session(SID1, "p-39", proj, ai_title="Some title")
        r = run(["phone", "Some title"], self.fh)
        self.assertIn("1 moved", r.stdout, r.stdout + r.stderr)

    def test_phone_skips_odd_session_id(self):
        proj = str(self.fh.home / "p")
        self.fh.session("x; touch PWNED #", "evil", proj)
        r = run(["phone", "evil"], self.fh, prog=HANDOFF)
        self.assertIn("odd session id", r.stdout)
        self.assertFalse([c for c in self.fh.calls() if c and c[0] in ("new-session", "new-window")])

    def test_unknown_command(self):
        self.assertEqual(run(["bogus"], self.fh, prog=HANDOFF).returncode, 2)


class Package(unittest.TestCase):
    def test_vsix_contents(self):
        with tempfile.TemporaryDirectory() as d:
            out = subprocess.run([sys.executable, "-I", str(REPO / "contrib/vscode/build-vsix.py"), d],
                                 capture_output=True, text=True, check=True).stdout.strip()
            import zipfile
            names = sorted(zipfile.ZipFile(out).namelist())
        self.assertEqual(names, sorted([
            "extension.vsixmanifest", "[Content_Types].xml",
            "extension/package.json", "extension/extension.js", "extension/README.md", "extension/CHANGELOG.md",
            "extension/media/icon.png", "extension/bin/agentferry", "extension/bin/agentferry-handoff",
            "extension/LICENSE"]))


if __name__ == "__main__":
    unittest.main()
