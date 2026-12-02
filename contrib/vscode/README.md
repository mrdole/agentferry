<img src="media/icon.png" alt="agentferry logo: a computer and a phone joined by a dotted line" width="96" align="right">

# agentferry for VS Code: move Claude Code sessions between desk, phone and cloud

> **Unofficial.** Not made by, affiliated with or supported by Anthropic. It reads Claude Code's local session
> files and attaches to the Claude Code extension's Sessions sidebar. Neither of those is a public interface,
> so a Claude Code update can break it until agentferry catches up.

You're working with Claude Code in a VS Code tab and want to keep going from your phone, or hand the task to
Claude Code on the web, then bring it back to the desk later. This extension adds a **Where** list to the Claude
Code Sessions sidebar:

```
WHERE: LOCAL · PHONE · CLOUD
▾ Local                 3
   ● Fix login redirect          idle · api        [📱] [☁]
   ● Theme tokens                working · ui      [📱] [☁]
▸ Local, other windows  5
▾ Phone                 1                          [take all back]
   ● Release notes draft         idle · docs       [🖥] [☁] [🔗]
▾ Cloud                 1                          [take all back]
   ☁ Flaky test hunt             in the cloud      [🖥] [↗]
```

- **Local → phone:** stops the VS Code copy and resumes the *same* conversation with Remote Control on, in a tmux
  window, so it shows up in the Claude phone app. Nothing is forked.
- **Phone → local:** stops the phone copy and reopens the conversation in the VS Code window that holds its project.
- **Local or phone → cloud:** starts a new Claude Code on the web session in the same repo. Claude Code can't
  move a conversation's history there, so its first message is the title and last messages of the conversation.
  The local copy is stopped. The cloud starts from what is pushed to GitHub, without uncommitted changes.
- **Cloud → local:** pulls the cloud conversation down with `claude --teleport` and opens it as a VS Code tab.
- Lights: green idle, yellow working, grey starting or gone, blue in the cloud. Take all back works on the Phone
  and Cloud sections. Sessions that are mid-turn ask before they move.
- A phone icon also sits in the Sessions panel title bar and on every Claude tab, with a quick pick of everything
  you can move.

## Install

1. Download `agentferry-<version>.vsix` from the [releases](https://github.com/mrdole/agentferry/releases).
2. VS Code → Extensions → `⋯` → **Install from VSIX…**, or `code --install-extension agentferry-<version>.vsix`.
3. Open the Claude Code sidebar's **Sessions** view; **Where** is below the session list.

It needs:
- Linux.
- The Claude Code CLI (`claude`) and the Claude Code VS Code extension, with the Sessions list turned on.
- `tmux`, `jq` and `python3` on PATH. The extension warns once if one is missing.
- For the phone: the Claude app and Remote Control (a claude.ai subscription).
- For the cloud: Claude Code on the web set up for the repo (GitHub connected). The folder must be one Claude
  Code already trusts.

The agentferry command-line tool is bundled; the extension doesn't need anything else installed. To use your own agentferry
instead, set `agentferry.path`.

## Settings

| Setting | Default | |
|---|---|---|
| `agentferry.path` | empty (bundled) | another agentferry command to run (user settings only; ignored in a folder's `.vscode/settings.json` and in untrusted folders) |
| `agentferry.closeTabOnSend` | `true` | close the stopped Claude tab after sending it away |
| `agentferry.refreshSeconds` | `15` | how often the list refreshes while the window is focused |
| `agentferry.eventLog` | `true` | write what each click did to `~/.local/state/agentferry/events.jsonl` (see Troubleshooting) |

Environment variables read by agentferry (`AGENTFERRY_TMUX_SESSION`, `AGENTFERRY_WORKSPACES`, ...) are listed in the
[main README](https://github.com/mrdole/agentferry#environment).

## Good to know

- Only cloud sessions started from agentferry are listed; Claude Code has no command that lists cloud sessions. Remove one
  from the list with right-click → Remove from list. It stays on claude.ai/code until you archive it there.
- Taking a session back from the cloud sends it one short "reply OK" message. A teleported conversation is only
  saved to disk after a message, and VS Code can't open it before that.
- Tabs are matched to sessions by title. A tab is only closed automatically when no other live session has the
  same title.

## Troubleshooting

- **View → Output → agentferry** (or **agentferry: Show log** in the Where list's `...` menu) shows every click in
  this window: `[id] handoff: start`, `picker shown`, `picked`, `asked: still working…`, `ran args=… code=0 ms=…`,
  then `end moved|partial|failed|cancelled|nothing|crashed` with the reason. For more detail (every command run,
  stderr) use **Developer: Set Log Level → agentferry → Trace**.
- If a send did nothing visible, it was probably cancelled (the list closed, or the still-working question was
  dismissed). The status bar shows "nothing moved (why)" for a few seconds, and the log has it.
- Across all windows and terminal moves: `agentferry events` (last 20), `agentferry events -f` (follow live),
  `--json` for raw lines. Ids, session names and outcomes only, never message text.
- For a bug report: **agentferry: Copy debug info** copies versions, settings and this window's recent events.
  It contains session titles; check it before you paste it anywhere public.

## License

MIT. Source and issues: <https://github.com/mrdole/agentferry>.
