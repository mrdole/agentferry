# Changelog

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
