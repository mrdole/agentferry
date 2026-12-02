# Changelog

## 0.6.0 (2026-12-02)
See what a click did, including the ones that end without a message.
- The **agentferry** output channel is now a log channel: timestamps and levels, `Developer: Set Log Level`, saved
  in the window's logs folder. Each click gets an action id; the log shows the list being shown, the pick, the
  still-working question and its answer, the command run with its exit code and time, and how it ended.
- When a send ends without moving anything (list closed, warning dismissed), the status bar says so for a few seconds.
- Unexpected errors in a command are logged with their stack and shown, not lost.
- The session list's refresh errors are logged once (not every refresh), and the `?` in the status bar opens the log.
- New event journal `~/.local/state/agentferry/events.jsonl`, shared by every VS Code window and by `agentferry
  phone|desk|cloud` from a terminal (ids, names, outcomes; never message text). `agentferry events [-n N] [-f] [--json]`
  shows it and follows it live. Turn it off with `agentferry.eventLog`.
- New commands: **agentferry: Show log** and **agentferry: Copy debug info** (versions, settings and this window's
  recent events, for a bug report; copied to the clipboard, not sent anywhere). Both are in the Where list's `...` menu.

## 0.5.2 (2026-12-01)
Sessions are named after their titles.
- `agentferry ps`, the handoff and the phone now use the conversation's title (a /rename title, a name you gave,
  else Claude Code's AI title), not Claude Code's placeholder name (`myproject-8b`), which changes every time
  the process restarts. NAME is the dashed form (`handoff-naming-issues`); sessions sharing a title get the start
  of their session id added.
- Moving a session to the phone passes the title to Remote Control, so the Claude app shows it too.
- Old names keep working: placeholder names, tmux window names, titles and session ids all find a session.
- Phone sessions are tracked by tmux window id and session id, not by window name.

## 0.5.1 (2026-12-01)
Security fix: update from 0.5.0.
- `agentferry.path` (the program the extension runs) is now read from user settings only. In 0.5.0 a folder's
  `.vscode/settings.json` could set it, so opening a crafted repo could run a program of its choosing.
- Declares Workspace Trust support: in untrusted folders `agentferry.path` is ignored.
- `agentferry-handoff` only accepts session ids in the form Claude Code writes before putting one in a command line.
- Tests (fake home, hostile session names, a real VS Code run) and CI.

## 0.5.0 (2026-12-01)
First public release, under the new name agentferry (was ccr).
- Commands are `agentferry` and `agentferry-handoff`; extension id `mrdole.agentferry`, settings `agentferry.*`.
- The old `CCR_*` environment variables still work, and `~/.local/state/ccr` moves to `~/.local/state/agentferry` on first run.
- New icon.

## 0.4.0 (2026-12-01)
First shared release.
- Where list in the Claude Code Sessions sidebar: Local, Local (other windows), Phone and Cloud, with lights.
- Move local ↔ phone (same conversation, no fork) and local/phone → cloud / cloud → local.
- Take all back on the Phone and Cloud sections; phone icon on the Sessions panel and on Claude tabs.
- The stopped tab closes after a send; a stale copy closes before a take back.
- Bundles the CLI (then `bin/ccr`, `bin/handoff`).
