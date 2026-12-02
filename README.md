<img src="contrib/vscode/media/logo.png" alt="agentferry logo: a computer and a phone joined by a dotted line" width="128" align="right">

# agentferry

Docker-style control of Claude Code sessions on one Linux box: see every live session, start new ones that you
can drive from the Claude phone app (Remote Control, in tmux), read their latest messages, and hand a
conversation between a VS Code tab (desk) and the phone without forking it.

**VS Code extension:** a Where list in the Claude Code Sessions sidebar that moves sessions between VS Code, the
phone and Claude Code on the web with one click, agentferry bundled. Download the `.vsix` from
[releases](https://github.com/mrdole/agentferry/releases); details in [contrib/vscode](contrib/vscode/README.md).
Unofficial, not affiliated with Anthropic.

```
$ agentferry ps
NAME            WHERE     STATUS  GROUP    PROJECT       UP
notes-94        phone     idle    ideas    notes         28m
myapp-ec        desk      idle    design   myapp         2h00m
```

| Command | Does |
|---|---|
| `agentferry ps [--filter KEY=VALUE] [--format json\|TEMPLATE]` | live sessions; filters and templates like docker (`--filter group=ui`, `'{{.Name}}\t{{.Link}}'`) |
| `agentferry new PROJECT [GROUP] [NAME] [-p FILE]` | new session in `~/Projects/PROJECT` from anywhere: `agentferry new webapp ui "theme fix"` |
| `agentferry run [-g GROUP] [-n NAME] [-p FILE]` | the same in the current folder (`agentferry` alone asks) |
| `agentferry groups` | VS Code Claude session groups per folder |
| `agentferry logs NAME [-n N] [--full]` | last messages of a conversation |
| `agentferry events [-n N] [-f] [--json]` | what the VS Code buttons (every window) and terminal moves did: picks, cancels, commands, exit codes, errors; `-f` follows live |
| `agentferry inspect NAME` | one session as JSON |
| `agentferry attach` / `stop NAME` | a phone session's tmux window |
| `agentferry phone` / `desk [NAME..]` | hand off (runs `agentferry-handoff`) |
| `agentferry cloud [-f] NAME..` | move to Claude Code on the web: a new cloud session started with a summary; `agentferry desk` pulls it back (teleport) |

Full docs: `man agentferry`, `man agentferry-handoff`.

## Install

```
make install                         # ~/.local (bin, share/man, share/bash-completion), no sudo
sudo make install PREFIX=/usr/local  # system-wide
make uninstall                       # same PREFIX as install
make check                           # syntax, man page lint, unit tests
make vscode-tasks                    # VS Code user tasks in every window (only if you have none yet)
make vsix                            # build the VS Code extension into dist/
make vscode-ext                      # build + install it into VS Code (then Reload Window)
make release                         # push tag vX.Y.Z; Actions builds, attests and publishes the .vsix
```

From any VS Code window: Terminal -> Run Task -> **agentferry: take over phone sessions** (this window's projects, or all)
or **agentferry: list sessions**. In a terminal: `agentferry desk --here`.

A button for it: `make vscode-ext` installs a small VS Code extension that puts a phone icon in the Claude
Code **Sessions** panel's title bar and on Claude tabs. Clicking it lists desk and phone sessions; pick one to send it
to the phone or take it back. A **Where** list in Claude's Sessions sidebar shows Local / Phone / Cloud with
lights and move buttons (contrib/vscode/README.md).

Needs: python3 (stdlib only), bash, tmux, the `claude` CLI, sqlite (python's), and VS Code with the Claude
extension for desk handoff and groups. `man` finds `~/.local/share/man` when `~/.local/bin` is on PATH.

## How it works

- **Live sessions** come from Claude Code's registry, `~/.claude/sessions/<pid>.json` (pid, session id, folder,
  name, status, entrypoint). Dead pids are skipped.
- **Phone sessions** run in tmux session `rc-resumed`, one window per session, started with
  `claude --remote-control NAME` (`--resume ID` for a handoff, `--session-id ID` for a new one). Window options
  `@sid`, `@cwd`, `@group` link the window back to the conversation.
- **Desk handoff** stops the tmux copy, brings forward the workspace window that holds the project (the
  `.code-workspace` in `~/Projects/workspaces` or `~/Projects` whose first folder is the project, else any that
  lists it, else the bare folder), then opens the conversation with the extension's link
  `vscode://anthropic.claude-code/open?session=ID`. It unsets `VSCODE_IPC_HOOK_CLI` so running it from one window's
  terminal doesn't pull another project's session into that window.
- **Groups** are read only, from VS Code's `state.vscdb` (`Anthropic.claude-code` -> `sessionGroups:<folder>`).
  VS Code keeps that state in memory and overwrites outside edits, so agentferry never writes it: the group goes into
  the session's name and `agentferry-handoff desk` reminds you to add the tab (Command Palette -> Claude Code: Add Session
  Tab to Group).

## Environment

| Variable | Default |
|---|---|
| `CLAUDE_CONFIG_DIR` | `~/.claude` |
| `XDG_CONFIG_HOME` | `~/.config` (VS Code state under `Code/User/globalStorage/`) |
| `AGENTFERRY_VSCODE_DB` | VS Code's `state.vscdb` |
| `AGENTFERRY_TMUX_SESSION` | `rc-resumed` |
| `AGENTFERRY_PROJECTS_DIR` | `~/Projects` (where `agentferry new` finds projects) |
| `HANDOFF_HOURS` | `12` (how far back `agentferry-handoff` looks with no names) |
| `AGENTFERRY_WORKSPACES` | `~/Projects/workspaces:~/Projects` (where desk handoff finds `.code-workspace` files) |

Exit codes: 0 ok, 1 runtime error (no such session, VS Code not running), 2 usage error, 130 Ctrl-C.

## Gotchas

- The first terminal `claude` run on a machine shows a one-time theme picker + notice; a phone session sits there
  until someone answers it (`agentferry attach NAME`). `agentferry run` and `agentferry-handoff phone` print the screen when that happens.
  Claude Code's occasional one-time notices (a changed default, with a choice to make) block it the same way.
- A button that seems to do nothing: `agentferry events` says what happened (usually the list closed or the
  still-working question was dismissed).
- After `agentferry-handoff phone` the old VS Code tab is stale: close it, don't type in it (that would fork the conversation).
- A session started in some other tmux session shows as `terminal`, not `phone`; `agentferry attach` only knows `rc-resumed`.
